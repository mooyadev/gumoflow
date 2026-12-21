// Endurecimento P1/P2 (v1.6.5): banco zerado, numeração de pedidos concorrente,
// CSV/formula injection, rate limit e-mail+IP, hash de sessão e /recuperar.
// Usa SQLite real (node:sqlite) com um adaptador no formato da API do D1.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import { insertOrderWithNumber, isOrderNumberConflict } from "../lib/order-number.js";
import { csvCell, neutralizeCsvFormula } from "../lib/csv-safe.js";
import { buildReportCsv } from "../lib/report-csv.js";
import { buildBackupCsv } from "../lib/backup.js";
import {
  handleEmailLogin,
  handleRecoveryCodeReset,
  LOGIN_EMAIL_GLOBAL_MAX_ATTEMPTS,
  LOGIN_IP_MAX_ATTEMPTS,
} from "../lib/auth-email.js";
import {
  createD1Session,
  extractSessionToken,
  hashSessionToken,
} from "../lib/auth-session-core.js";
import { hashPassword, sha256Hex } from "../lib/password.js";

// ---------------------------------------------------------------------------
// Adaptador D1 → node:sqlite (prepare/bind/first/all/run, exec por linha, batch atômico)
// ---------------------------------------------------------------------------
// Chaves estrangeiras ligadas, como no D1.
function createD1(sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })) {
  const stats = { batchFailures: 0 };

  function prepare(sql) {
    let params = [];
    const stmt = {
      sql,
      bind(...values) {
        params = values.map((v) => (typeof v === "boolean" ? Number(v) : v));
        return stmt;
      },
      async first() {
        return sqlite.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
      },
      runSync() {
        return sqlite.prepare(sql).run(...params);
      },
    };
    return stmt;
  }

  return {
    sqlite,
    stats,
    prepare,
    // O D1 divide o texto do exec por linha.
    async exec(text) {
      for (const line of String(text).split("\n")) {
        if (line.trim()) sqlite.exec(line);
      }
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s.runSync());
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        stats.batchFailures += 1;
        throw error;
      }
    },
  };
}

function tableSql(db, name) {
  return db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)?.sql ?? "";
}

async function freshDb(env = {}) {
  const db = createD1();
  await ensureSchema(db, env);
  return db;
}

// ---------------------------------------------------------------------------
// 1. Banco D1 zerado: orders.share_token
// ---------------------------------------------------------------------------
test("banco zerado: a migração completa cria orders.share_token e o índice único", async () => {
  const db = await freshDb();

  assert.match(tableSql(db, "orders"), /\bshare_token\b/, "orders.share_token deve existir após o rebuild");
  const index = db.sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_orders_share'")
    .get();
  assert.ok(index, "índice único idx_orders_share deve existir");
  assert.match(index.sql, /UNIQUE/i);

  const version = db.sqlite.prepare("SELECT value FROM app_meta WHERE key = 'schema_version'").get();
  assert.equal(Number(version.value), SCHEMA_VERSION);
  assert.equal(SCHEMA_VERSION, 8);
});

test("banco zerado com seed demo: o link público consegue gravar e achar share_token", async () => {
  const db = await freshDb({ SEED_PASSWORD: "senha-de-teste-123", NODE_ENV: "test" });
  const order = db.sqlite.prepare("SELECT id FROM orders ORDER BY id LIMIT 1").get();
  assert.ok(order, "seed demo deve criar pedidos");

  await db.prepare("UPDATE orders SET share_token = ? WHERE id = ?").bind("tok-publico-1", order.id).run();
  const found = await db.prepare("SELECT id FROM orders WHERE share_token = ?").bind("tok-publico-1").first();
  assert.equal(found.id, order.id);

  // O mesmo token não pode ir para dois pedidos (índice único).
  const other = db.sqlite.prepare("SELECT id FROM orders WHERE id <> ? LIMIT 1").get(order.id);
  await assert.rejects(
    db.prepare("UPDATE orders SET share_token = ? WHERE id = ?").bind("tok-publico-1", other.id).run(),
    /UNIQUE/,
  );
});

test("banco na v3 sem share_token: a migração incremental v4 corrige e encerra sessões/convites legados", async () => {
  const db = await freshDb();
  // Simula um banco v3 afetado pelo bug: orders sem share_token, sessões em texto puro
  // e um convite legado pendente.
  db.sqlite.exec("DROP INDEX idx_orders_share");
  db.sqlite.exec("ALTER TABLE orders DROP COLUMN share_token");
  db.sqlite.exec("DELETE FROM app_meta WHERE key = 'migration_v4'");
  db.sqlite.exec("UPDATE app_meta SET value = '3' WHERE key = 'schema_version'");
  db.sqlite.exec("INSERT INTO users (name, email, password_hash) VALUES ('Ana', 'ana@loja.com.br', 'x')");
  db.sqlite.exec("INSERT INTO sessions (token, user_id, expires_at) VALUES ('tokenpuro', 1, '2099-01-01 00:00:00')");
  db.sqlite.exec("INSERT INTO invites (token, email) VALUES ('legado', 'bia@loja.com.br')");
  assert.doesNotMatch(tableSql(db, "orders"), /\bshare_token\b/);

  await ensureSchema(db, {});

  assert.match(tableSql(db, "orders"), /\bshare_token\b/);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0, "sessões em texto puro são encerradas");
  assert.ok(db.sqlite.prepare("SELECT used_at FROM invites WHERE token = 'legado'").get().used_at, "convite legado invalidado");
  assert.equal(Number(db.sqlite.prepare("SELECT value FROM app_meta WHERE key = 'schema_version'").get().value), 8, "v3 sobe direto até a v8 (v4 + v5 + v6 + v7 + v8)");

  // Idempotente: rodar de novo não apaga sessões novas.
  db.sqlite.exec("INSERT INTO sessions (token, user_id, expires_at) VALUES ('nova', 1, '2099-01-01 00:00:00')");
  db.sqlite.exec("UPDATE app_meta SET value = '3' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
});

// ---------------------------------------------------------------------------
// 2. Numeração de pedido com conflito UNIQUE
// ---------------------------------------------------------------------------
async function dbWithClient() {
  const db = await freshDb();
  db.sqlite.exec("INSERT INTO users (name, email, password_hash) VALUES ('Dono', 'dono@loja.com.br', 'x')");
  db.sqlite.exec("INSERT INTO companies (user_id, name) VALUES (1, 'Loja')");
  db.sqlite.exec("INSERT INTO clients (company_id, name) VALUES (1, 'Cliente')");
  return db;
}

function orderStatements(db, companyId, label) {
  return (number) => [
    db
      .prepare("INSERT INTO orders (company_id, number, client_id, status, total_cents) VALUES (?, ?, 1, 'orcamento', 100)")
      .bind(companyId, number),
    db
      .prepare(
        "INSERT INTO order_items (order_id, description, quantity, unit_price_cents) VALUES ((SELECT id FROM orders WHERE number = ? AND company_id = ?), ?, 1, 100)",
      )
      .bind(number, companyId, label),
  ];
}

test("numeração: criações simultâneas recebem números distintos com retry em conflito UNIQUE", async () => {
  const db = await dbWithClient();

  // As 3 leem MAX(number) antes de qualquer uma gravar → as 2 últimas colidem e repetem.
  const numbers = await Promise.all([
    insertOrderWithNumber(db, 1, orderStatements(db, 1, "A")),
    insertOrderWithNumber(db, 1, orderStatements(db, 1, "B")),
    insertOrderWithNumber(db, 1, orderStatements(db, 1, "C")),
  ]);

  assert.deepEqual([...numbers].sort(), [1, 2, 3]);
  assert.ok(db.stats.batchFailures >= 1, "deve ter havido ao menos um conflito real de UNIQUE");

  // Nenhum pedido sem item e nenhum item órfão: a transação que falhou não deixou resto.
  const rows = db.sqlite
    .prepare("SELECT o.number, COUNT(i.id) AS items FROM orders o LEFT JOIN order_items i ON i.order_id = o.id GROUP BY o.id ORDER BY o.number")
    .all();
  assert.deepEqual(rows.map((r) => [r.number, r.items]), [[1, 1], [2, 1], [3, 1]]);
});

test("numeração: erro que não é conflito de número sobe sem retry; limite de tentativas tem mensagem em pt-BR", async () => {
  const db = await dbWithClient();

  // Cliente inexistente → erro de FOREIGN KEY, não de numeração: não repete.
  const before = db.stats.batchFailures;
  await assert.rejects(
    insertOrderWithNumber(db, 1, (number) => [
      db.prepare("INSERT INTO orders (company_id, number, client_id) VALUES (1, ?, 999)").bind(number),
    ]),
    /FOREIGN KEY/,
  );
  assert.equal(db.stats.batchFailures - before, 1);

  // Conflito permanente → desiste após o limite com mensagem amigável.
  const stuck = {
    prepare: () => ({ bind: () => ({ first: async () => ({ n: 1 }) }) }),
    batch: async () => {
      throw new Error("D1_ERROR: UNIQUE constraint failed: orders.company_id, orders.number: SQLITE_CONSTRAINT");
    },
  };
  await assert.rejects(insertOrderWithNumber(stuck, 1, () => [], { maxAttempts: 3 }), /Tente salvar de novo/);

  assert.equal(isOrderNumberConflict(new Error("UNIQUE constraint failed: orders.company_id, orders.number")), true);
  assert.equal(isOrderNumberConflict(new Error("UNIQUE constraint failed: orders.share_token")), false);
  assert.equal(isOrderNumberConflict(new Error("FOREIGN KEY constraint failed")), false);
});

// ---------------------------------------------------------------------------
// 3. CSV/formula injection
// ---------------------------------------------------------------------------
test("CSV: células que começam com = + - @ (e tab/CR) viram texto com apóstrofo", () => {
  assert.equal(neutralizeCsvFormula("=HYPERLINK(\"http://x\")"), "'=HYPERLINK(\"http://x\")");
  assert.equal(neutralizeCsvFormula("+5511999990000"), "'+5511999990000");
  assert.equal(neutralizeCsvFormula("-2+3"), "'-2+3");
  assert.equal(neutralizeCsvFormula("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(neutralizeCsvFormula("\t=1"), "'\t=1");
  assert.equal(neutralizeCsvFormula("Construtora Vale Verde"), "Construtora Vale Verde");
  assert.equal(neutralizeCsvFormula("Loja = Matriz"), "Loja = Matriz", "só o primeiro caractere importa");

  assert.equal(csvCell('=1+1 "x"'), `"'=1+1 ""x"""`);
  assert.equal(csvCell(-3), '"-3"', "números de verdade não são alterados");
  assert.equal(csvCell(null), '""');
});

test("CSV: relatório e backup neutralizam fórmulas vindas do cadastro", () => {
  const report = buildReportCsv({
    companyName: "=cmd|' /C calc'!A0",
    periodLabel: "30 dias",
    sumCents: 1000,
    confirmedCount: 1,
    totalRecords: 1,
    averageCents: 1000,
    conversionRate: 100,
    topProducts: [{ description: "@SUM(1+1)", quantity: 2, total: 1000 }],
    topClients: [{ name: "+HYPERLINK(\"http://mal\")", orders: 1, total: 1000 }],
    orders: [{ number: 1, created_at: "2026-12-18 10:00:00", client_name: "-Cliente", status: "aprovado", total_cents: 1000 }],
  });
  assert.ok(report.includes(`"'=cmd|' /C calc'!A0"`));
  assert.ok(report.includes(`"'@SUM(1+1)"`));
  assert.ok(report.includes(`"'+HYPERLINK(""http://mal"")"`));
  assert.ok(report.includes(`"'-Cliente"`));
  assert.ok(!/(^|;)"[=+\-@]/m.test(report), "nenhuma célula do relatório começa com fórmula");

  const backup = buildBackupCsv({
    company: { name: "Loja" },
    clients: [{ id: 1, name: "=1+2", phone: "+55 65 99999-0000", document: "", address: "@rua", active: 1 }],
    products: [{ id: 1, code: "-X1", name: "Produto", category: "Geral", unit: "un", price_cents: 100, cost_cents: 0, stock: 1, min_stock: 0, active: 1 }],
    orders: [],
    items: [],
  });
  assert.ok(!/(^|;)"[=+\-@]/m.test(backup), "nenhuma célula do backup começa com fórmula");
  assert.ok(backup.includes(`"'=1+2"`));
});

// ---------------------------------------------------------------------------
// 4. Rate limit do login por e-mail + IP
// ---------------------------------------------------------------------------
async function dbWithLoginUser() {
  const db = await freshDb();
  db.sqlite
    .prepare("INSERT INTO users (name, email, password_hash, active) VALUES (?, ?, ?, 1)")
    .run("Maria", "maria@loja.com.br", await hashPassword("FlowPass123"));
  return db;
}

const login = (db, ip, password, nowMs, email = "maria@loja.com.br") =>
  handleEmailLogin({ db, email, password, clientIp: ip }, { nowMs });

test("rate limit: 5 erros de um IP atacante não bloqueiam a vítima em outro IP", async () => {
  const db = await dbWithLoginUser();
  const t0 = Date.parse("2026-12-18T12:00:00Z");

  for (let i = 0; i < 5; i += 1) {
    assert.equal((await login(db, "203.0.113.66", "errada", t0 + i)).status, 401);
  }
  // O atacante fica bloqueado no par e-mail+IP…
  assert.equal((await login(db, "203.0.113.66", "FlowPass123", t0 + 10)).status, 429);
  // …e a dona da conta entra normalmente do IP dela.
  const victim = await login(db, "198.51.100.10", "FlowPass123", t0 + 20);
  assert.equal(victim.status, 200);
  assert.ok(victim.session?.cookieValue);
});

test("rate limit: limite global por e-mail barra ataque distribuído; limite por IP barra varredura", async () => {
  const db = await dbWithLoginUser();
  const t0 = Date.parse("2026-12-18T13:00:00Z");

  // 30 IPs diferentes, 1 erro cada → o e-mail trava globalmente.
  for (let i = 0; i < LOGIN_EMAIL_GLOBAL_MAX_ATTEMPTS; i += 1) {
    assert.equal((await login(db, `192.0.2.${i + 1}`, "errada", t0 + i)).status, 401);
  }
  assert.equal((await login(db, "198.51.100.200", "FlowPass123", t0 + 100)).status, 429);
  // Depois da janela de 15 minutos, volta a funcionar.
  assert.equal((await login(db, "198.51.100.200", "FlowPass123", t0 + 16 * 60 * 1000)).status, 200);

  // Um IP testando muitos e-mails diferentes trava no limite por IP.
  const t1 = t0 + 60 * 60 * 1000;
  for (let i = 0; i < LOGIN_IP_MAX_ATTEMPTS; i += 1) {
    await login(db, "203.0.113.99", "errada", t1 + i, `alvo${i}@loja.com.br`);
  }
  assert.equal((await login(db, "203.0.113.99", "FlowPass123", t1 + 100)).status, 429);
});

// ---------------------------------------------------------------------------
// 5. Hash SHA-256 de sessions.token
// ---------------------------------------------------------------------------
test("sessão: o D1 guarda só o hash SHA-256 do token; o cookie continua validando", async () => {
  const db = await dbWithLoginUser();
  const secret = "gumoflow-session-secret-test-key-32-bytes";
  const session = await createD1Session(db, 1, { sessionSecret: secret });

  const stored = db.sqlite.prepare("SELECT token FROM sessions").all();
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0].token, session.rawToken, "o token em texto puro não pode estar no banco");
  assert.equal(stored[0].token, await sha256Hex(session.rawToken));
  assert.match(stored[0].token, /^[0-9a-f]{64}$/);

  // Caminho do getUser(): cookie → token → hash → linha da sessão.
  const fromCookie = await extractSessionToken(session.cookieValue, secret);
  const row = await db
    .prepare("SELECT user_id FROM sessions WHERE token = ? AND expires_at > datetime('now')")
    .bind(await hashSessionToken(fromCookie))
    .first();
  assert.equal(row.user_id, 1);

  // Quem tem só o valor do banco não consegue autenticar (o hash do hash não existe).
  const forged = await db.prepare("SELECT 1 FROM sessions WHERE token = ?").bind(await hashSessionToken(stored[0].token)).first();
  assert.equal(forged, null);
});

// ---------------------------------------------------------------------------
// /recuperar: rate limit + active = 1
// ---------------------------------------------------------------------------
test("/recuperar: exige conta ativa, aplica rate limit e troca a senha encerrando sessões", async () => {
  const db = await dbWithLoginUser();
  const codeHash = await hashPassword("ABCD2345EFGH");
  db.sqlite.prepare("UPDATE users SET recovery_hash = ? WHERE id = 1").run(codeHash);
  db.sqlite.prepare("INSERT INTO users (name, email, password_hash, active, recovery_hash) VALUES ('Inativa', 'inativa@loja.com.br', 'x', 0, ?)").run(codeHash);
  db.sqlite.exec("INSERT INTO sessions (token, user_id, expires_at) VALUES ('s1', 1, '2099-01-01 00:00:00')");
  const t0 = Date.parse("2026-12-18T14:00:00Z");
  const recover = (email, code, ip, nowMs, password = "NovaSenha123") =>
    handleRecoveryCodeReset({ db, email, code, password, clientIp: ip }, { nowMs });

  // Conta inativa com o código certo: recusada com a mesma resposta genérica.
  assert.deepEqual(await recover("inativa@loja.com.br", "ABCD2345EFGH", "198.51.100.1", t0), { status: 401, error: "1" });

  // 5 códigos errados no mesmo par e-mail+IP → bloqueio, mesmo com o código certo.
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await recover("maria@loja.com.br", "ERRADO000000", "203.0.113.5", t0 + i)).status, 401);
  }
  assert.equal((await recover("maria@loja.com.br", "ABCD2345EFGH", "203.0.113.5", t0 + 10)).status, 429);

  // Outro IP, código certo: troca a senha e encerra as sessões.
  assert.equal((await recover("maria@loja.com.br", "ABCD2345EFGH", "198.51.100.9", t0 + 20)).status, 200);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = 1").get().n, 0);
  assert.equal((await login(db, "198.51.100.9", "NovaSenha123", t0 + 30)).status, 200);

  // Senha curta continua recusada antes de qualquer consulta.
  assert.equal((await recover("maria@loja.com.br", "ABCD2345EFGH", "198.51.100.9", t0 + 40, "curta")).error, "curta");
});
