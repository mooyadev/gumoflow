// Radar "Quem abriu o orçamento" + aprovação digital do cliente (v1.19.0, ADR-022).
// SQLite real (node:sqlite) no formato do D1; só o `ntfy` (rede externa) é mockado.
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createD1Session } from "../lib/auth-session-core.js";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import { formatRelativeTime } from "../lib/format.js";
import { maskNtfyTopic, normalizeNtfyTopic, sendNtfy } from "../lib/ntfy.js";
import { convertQuoteToOrderCore, createOrderCore, updateOrderCore } from "../lib/order-workflow.js";
import { buildOrderListSearch, loadOrdersForExport, loadOrdersPage, parseOrderListParams } from "../lib/orders-list.js";
import {
  handleQuoteApproval,
  handleQuoteView,
  hashVisitorIp,
  isAutomatedVisit,
  APPROVAL_MAX_ATTEMPTS,
  quoteRadarState,
} from "../lib/quote-radar.js";
import { findPublicOrder, regenerateShareToken } from "../lib/share-link.js";
import { buildQuoteAdjustWhatsAppUrl, buildQuoteApprovedWhatsAppUrl } from "../lib/whatsapp.js";

function createD1(sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })) {
  function prepare(sql) {
    let params = [];
    const stmt = {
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
    prepare,
    async exec(text) {
      for (const line of String(text).split("\n")) if (line.trim()) sqlite.exec(line);
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => ({ meta: { changes: Number(s.runSync().changes) } }));
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const run = (db, sql, ...params) => db.sqlite.prepare(sql).run(...params);
const one = (db, sql, ...params) => db.sqlite.prepare(sql).get(...params);
const orderRow = (db, id) => one(db, "SELECT * FROM orders WHERE id = ?", id);

const CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const T0 = Date.parse("2026-12-22T15:00:00Z");

let companySeq = 0;
async function seedQuote(db, { ntfyTopic = "loja-teste-x9k2", stock = 100, extras } = {}) {
  companySeq += 1;
  const userId = Number(
    run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", `dono${companySeq}@loja.com.br`)
      .lastInsertRowid,
  );
  const companyId = Number(
    run(
      db,
      "INSERT INTO companies (user_id, name, whatsapp, ntfy_topic) VALUES (?, 'Loja', '65999990000', ?)",
      userId,
      ntfyTopic,
    ).lastInsertRowid,
  );
  const clientId = Number(
    run(db, "INSERT INTO clients (company_id, name) VALUES (?, 'Mercado Sol')", companyId).lastInsertRowid,
  );
  const productId = Number(
    run(
      db,
      "INSERT INTO products (company_id, name, code, unit, price_cents, cost_cents, stock, min_stock) VALUES (?, 'Parafuso', 'PF', 'un', 1000, 777, ?, 1)",
      companyId,
      stock,
    ).lastInsertRowid,
  );
  const quote = await addQuote(db, { companyId, userId, clientId, productId }, extras);
  return { userId, companyId, clientId, productId, ...quote };
}

async function addQuote(db, seed, extras) {
  const created = await createOrderCore(db, {
    companyId: seed.companyId,
    userId: seed.userId,
    clientId: seed.clientId,
    items: [{ productId: seed.productId, quantity: 2 }],
    extras,
  });
  assert.equal(created.ok, true, created.error);
  const { token } = await regenerateShareToken(db, { companyId: seed.companyId, orderId: created.id });
  return { orderId: created.id, token };
}

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

/** `ntfy` falso: registra os envios e responde (ou falha) como pedido. */
function fakeNtfy(respond = async () => new Response("{}", { status: 200 })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return respond(url, init);
  };
  return { calls, fetchImpl };
}

function visit(token, { ip = "200.1.1.1", ua = CHROME, method = "POST", headers = {}, body } = {}) {
  return {
    token,
    request: {
      method,
      headers: new Headers({ "cf-connecting-ip": ip, ...(ua ? { "user-agent": ua } : {}), ...headers }),
      json: async () => body,
    },
  };
}

const view = (db, token, options = {}) =>
  handleQuoteView(db, { ...visit(token, options), nowMs: T0, ...options });
const approve = (db, token, body = { nome: "Maria Souza" }, options = {}) =>
  handleQuoteApproval(db, { ...visit(token, { ...options, body }), ...options });

// ---------------------------------------------------------------------------
// Migração v13 → v14
// ---------------------------------------------------------------------------
test("SCHEMA_VERSION cobre a v14", () => {
  assert.ok(SCHEMA_VERSION >= 14);
});

test("migração v13 → v14 preserva os dados, é idempotente e libera o radar", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  run(db, "UPDATE orders SET client_approved_at = '2026-12-01 10:00:00' WHERE id = ?", seed.orderId);
  // Volta o banco ao formato da v13.
  run(db, "DROP TABLE quote_view_hits");
  for (const col of ["viewed_at", "last_viewed_at", "view_count", "client_approved_by", "client_approved_note", "client_approved_ip_hash"]) {
    run(db, `ALTER TABLE orders DROP COLUMN ${col}`);
  }
  run(db, "ALTER TABLE companies DROP COLUMN ntfy_topic");
  run(db, "UPDATE app_meta SET value = '13' WHERE key = 'schema_version'");
  const before = { ...orderRow(db, seed.orderId) };

  await ensureSchema(db, {});
  assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
  const after = { ...orderRow(db, seed.orderId) };
  for (const [key, value] of Object.entries(before)) assert.deepEqual(after[key], value, key);
  assert.equal(after.view_count, 0);
  assert.equal(after.viewed_at, null);

  run(db, "UPDATE orders SET view_count = 3 WHERE id = ?", seed.orderId);
  run(db, "UPDATE app_meta SET value = '13' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  assert.equal(orderRow(db, seed.orderId).view_count, 3, "rodar de novo não zera nada");
});

// ---------------------------------------------------------------------------
// Radar de abertura
// ---------------------------------------------------------------------------
test("abertura real registra viewed_at, last_viewed_at e view_count = 1 sem mexer em updated_at", async () => {
  const db = await freshDb();
  const { token, orderId } = await seedQuote(db);
  run(db, "UPDATE orders SET updated_at = '2026-01-01 00:00:00' WHERE id = ?", orderId);

  assert.equal((await view(db, token)).counted, true);
  const row = orderRow(db, orderId);
  assert.equal(row.view_count, 1);
  assert.equal(row.viewed_at, "2026-12-22 15:00:00");
  assert.equal(row.last_viewed_at, "2026-12-22 15:00:00");
  assert.equal(row.updated_at, "2026-01-01 00:00:00", "abrir o link não conta como atividade da empresa");
});

test("bots, previews, HEAD e prefetch não contam nem disparam ntfy", async () => {
  const db = await freshDb();
  const { token, orderId } = await seedQuote(db);
  const ntfy = fakeNtfy();
  const ignored = [
    { ua: "WhatsApp/2.24.6.77 A" },
    { ua: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)" },
    { ua: "meta-externalagent/1.1" },
    { ua: "TelegramBot (like TwitterBot)" },
    { ua: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)" },
    { ua: "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" },
    { ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" },
    { ua: "Mozilla/5.0 (Macintosh) AppleWebKit/600.2.5 (Applebot/0.1; +http://www.apple.com/go/applebot)" },
    { ua: "curl/8.5.0" },
    { ua: "" },
    { method: "HEAD" },
    { headers: { purpose: "prefetch" } },
    { headers: { "sec-purpose": "prefetch;prerender" } },
    { headers: { "next-router-prefetch": "1" } },
  ];
  for (const [i, options] of ignored.entries()) {
    const result = await view(db, token, { ...options, ip: `10.0.0.${i}`, fetchImpl: ntfy.fetchImpl });
    assert.equal(result.counted, false, JSON.stringify(options));
  }
  assert.equal(orderRow(db, orderId).view_count, 0);
  assert.equal(orderRow(db, orderId).viewed_at, null);
  assert.equal(ntfy.calls.length, 0);
});

test("navegador embutido do Instagram/Facebook e celular CUBOT são pessoas, não bots", () => {
  for (const ua of [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 350.0",
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/139.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/450.0]",
    "Mozilla/5.0 (Linux; Android 12; CUBOT P60) AppleWebKit/537.36 Chrome/139.0 Mobile Safari/537.36",
  ]) {
    assert.equal(isAutomatedVisit({ method: "POST", headers: new Headers({ "user-agent": ua }) }), false, ua);
  }
});

test("dono e vendedor logados da própria empresa não contam; login de outra empresa conta", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  const other = await seedQuote(db);
  const vendedor = Number(
    run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Vend', 'vend@loja.com.br', 'h')").lastInsertRowid,
  );
  run(db, "INSERT INTO company_users (company_id, user_id, role) VALUES (?, ?, 'vendedor')", seed.companyId, vendedor);
  const ntfy = fakeNtfy();
  const secret = "segredo-de-sessao-com-32-caracteres";

  for (const userId of [seed.userId, vendedor]) {
    const { cookieValue } = await createD1Session(db, userId, { sessionSecret: secret });
    const result = await view(db, seed.token, { sessionCookie: cookieValue, secret, fetchImpl: ntfy.fetchImpl });
    assert.equal(result.reason, "team");
  }
  assert.equal(orderRow(db, seed.orderId).view_count, 0);
  assert.equal(ntfy.calls.length, 0);

  const outsider = await createD1Session(db, other.userId, { sessionSecret: secret });
  const counted = await view(db, seed.token, {
    sessionCookie: outsider.cookieValue,
    secret,
    fetchImpl: ntfy.fetchImpl,
  });
  assert.equal(counted.counted, true);

  // Sessão vencida não protege mais.
  const expired = await createD1Session(db, seed.userId, { sessionSecret: secret });
  run(db, "UPDATE sessions SET expires_at = '2020-01-01 00:00:00'");
  const again = await view(db, seed.token, { ip: "200.9.9.9", sessionCookie: expired.cookieValue, secret });
  assert.equal(again.counted, true);
});

test("debounce de 60s por IP: não conta em dobro nem repete push; depois da janela conta", async () => {
  const db = await freshDb();
  const { token, orderId } = await seedQuote(db);
  const ntfy = fakeNtfy();
  const at = (ms, ip) => view(db, token, { nowMs: T0 + ms, ip, fetchImpl: ntfy.fetchImpl });

  await Promise.all([at(0), at(0), at(0)]);
  assert.equal(orderRow(db, orderId).view_count, 1, "acessos simultâneos contam uma vez");
  assert.equal((await at(59_000)).counted, false);
  assert.equal(orderRow(db, orderId).last_viewed_at, "2026-12-22 15:00:00");

  assert.equal((await at(60_000)).counted, true);
  const row = orderRow(db, orderId);
  assert.equal(row.view_count, 2);
  assert.equal(row.viewed_at, "2026-12-22 15:00:00", "a primeira abertura não muda");
  assert.equal(row.last_viewed_at, "2026-12-22 15:01:00");

  assert.equal((await at(61_000, "200.2.2.2")).counted, true, "outro IP conta na hora");
  assert.equal(orderRow(db, orderId).view_count, 3);
  assert.equal(ntfy.calls.length, 1, "push só na 1ª abertura");
});

test("o IP nunca é gravado em texto puro: só SHA-256 com segredo", async () => {
  const db = await freshDb();
  const { token, orderId } = await seedQuote(db);
  const ip = "203.0.113.77";
  await view(db, token, { ip, secret: "pimenta" });
  await approve(db, token, { nome: "Maria" }, { ip, secret: "pimenta" });

  const hash = await hashVisitorIp(ip, "pimenta");
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(hash, await hashVisitorIp(ip, "outra"));
  assert.equal(one(db, "SELECT ip_hash FROM quote_view_hits").ip_hash, hash);
  assert.equal(orderRow(db, orderId).client_approved_ip_hash, hash);
  const dump = JSON.stringify([
    db.sqlite.prepare("SELECT * FROM quote_view_hits").all(),
    db.sqlite.prepare("SELECT * FROM orders").all(),
    db.sqlite.prepare("SELECT * FROM auth_rate_limits").all(),
  ]);
  assert.equal(dump.includes(ip), false);
});

test("token inválido, link expirado e pedido já convertido não contam abertura", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  assert.equal((await view(db, "' OR 1=1 --")).counted, false);
  run(db, "UPDATE orders SET share_expires_at = datetime('now', '-1 minute') WHERE id = ?", seed.orderId);
  assert.equal((await view(db, seed.token)).counted, false);
  run(db, "UPDATE orders SET share_expires_at = datetime('now', '+1 day'), status = 'aprovado' WHERE id = ?", seed.orderId);
  assert.equal((await view(db, seed.token)).counted, false);
  assert.equal(orderRow(db, seed.orderId).view_count, 0);
});

// ---------------------------------------------------------------------------
// Aprovação digital
// ---------------------------------------------------------------------------
test("aprovação grava o aceite, mantém o orçamento aberto e não mexe em estoque nem parcelas", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  const result = await approve(db, seed.token, { nome: "  Maria   Souza ", observacao: " Entregar de manhã " });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, alreadyApproved: false });

  const row = orderRow(db, seed.orderId);
  assert.ok(row.client_approved_at);
  assert.equal(row.client_approved_by, "Maria Souza");
  assert.equal(row.client_approved_note, "Entregar de manhã");
  assert.match(row.client_approved_ip_hash, /^[a-f0-9]{64}$/);
  assert.equal(row.status, "orcamento");
  assert.equal(one(db, "SELECT stock FROM products WHERE id = ?", seed.productId).stock, 100);
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM pedido_parcelas").n, 0);

  // O vendedor confirma com 1 clique; o aceite continua registrado.
  const converted = await convertQuoteToOrderCore(db, { companyId: seed.companyId, orderId: seed.orderId });
  assert.equal(converted.ok, true);
  assert.equal(orderRow(db, seed.orderId).client_approved_by, "Maria Souza");
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM pedido_parcelas").n, 1);
});

test("aprovação é idempotente: repetir não regrava o aceite nem repete o push", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  const ntfy = fakeNtfy();
  await approve(db, seed.token, { nome: "Maria" }, { fetchImpl: ntfy.fetchImpl });
  const first = { ...orderRow(db, seed.orderId) };
  const again = await approve(db, seed.token, { nome: "João", observacao: "x" }, { ip: "9.9.9.9", fetchImpl: ntfy.fetchImpl });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, { ok: true, alreadyApproved: true });
  assert.deepEqual({ ...orderRow(db, seed.orderId) }, first);
  assert.equal(ntfy.calls.length, 1);
});

test("aprovação exige nome e limita o tamanho dos textos", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  for (const body of [{ nome: "   " }, {}, null, { nome: { a: 1 } }]) {
    assert.equal((await approve(db, seed.token, body)).status, 400);
  }
  assert.equal(orderRow(db, seed.orderId).client_approved_at, null);
  await approve(db, seed.token, { nome: "a".repeat(300), observacao: "b".repeat(5000) });
  assert.equal(orderRow(db, seed.orderId).client_approved_by.length, 80);
  assert.equal(orderRow(db, seed.orderId).client_approved_note.length, 500);
});

test("aprovação bloqueia orçamento vencido, convertido e cancelado; link inválido dá 404", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  const attempt = async (sql) => {
    const q = await addQuote(db, seed);
    run(db, sql, q.orderId);
    const result = await approve(db, q.token);
    return { result, row: orderRow(db, q.orderId) };
  };

  for (const [sql, reason] of [
    ["UPDATE orders SET valid_until = '2020-01-01' WHERE id = ?", "expired"],
    ["UPDATE orders SET valid_until = NULL, created_at = '2020-01-01 10:00:00' WHERE id = ?", "expired"],
    ["UPDATE orders SET status = 'aprovado' WHERE id = ?", "not_quote"],
    ["UPDATE orders SET status = 'separacao' WHERE id = ?", "not_quote"],
    ["UPDATE orders SET status = 'cancelado' WHERE id = ?", "not_quote"],
  ]) {
    const { result, row } = await attempt(sql);
    assert.equal(result.status, 409, sql);
    assert.equal(result.body.reason, reason, sql);
    assert.equal(row.client_approved_at, null, sql);
  }

  // Cancelado depois de aprovado também não devolve "aprovado".
  const cancelled = await attempt(
    "UPDATE orders SET status = 'cancelado', client_approved_at = '2026-12-01 10:00:00' WHERE id = ?",
  );
  assert.equal(cancelled.result.status, 409);

  assert.equal((await approve(db, "ab".repeat(18), undefined, { ip: "7.7.7.7" })).status, 404);
});

test("aprovação respeita o rate limit de 10 por hora por IP, sem afetar outro IP", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  assert.equal(APPROVAL_MAX_ATTEMPTS, 10);
  const nowMs = Date.now();
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await approve(db, seed.token, {}, { nowMs })).status, 400);
  }
  const blocked = await approve(db, seed.token, { nome: "Maria" }, { nowMs });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.retryAfterSec > 0);
  assert.equal(orderRow(db, seed.orderId).client_approved_at, null);

  assert.equal((await approve(db, seed.token, { nome: "Maria" }, { nowMs, ip: "8.8.8.8" })).status, 200);
  assert.equal((await approve(db, seed.token, { nome: "Maria" }, { nowMs: nowMs + 61 * 60_000 })).status, 200);
});

test("editar o orçamento aprovado apaga o aceite: o cliente aprovou outra versão", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  await approve(db, seed.token, { nome: "Maria", observacao: "ok" });
  const edited = await updateOrderCore(db, {
    companyId: seed.companyId,
    orderId: seed.orderId,
    clientId: seed.clientId,
    items: [{ productId: seed.productId, quantity: 50 }],
  });
  assert.equal(edited.ok, true, edited.error);
  const row = orderRow(db, seed.orderId);
  for (const col of ["client_approved_at", "client_approved_by", "client_approved_note", "client_approved_ip_hash"]) {
    assert.equal(row[col], null, col);
  }

  // Já convertido, editar mantém o histórico do aceite.
  await approve(db, seed.token, { nome: "Maria" });
  await convertQuoteToOrderCore(db, { companyId: seed.companyId, orderId: seed.orderId });
  await updateOrderCore(db, {
    companyId: seed.companyId,
    orderId: seed.orderId,
    clientId: seed.clientId,
    items: [{ productId: seed.productId, quantity: 3 }],
  });
  assert.equal(orderRow(db, seed.orderId).client_approved_by, "Maria");
});

// ---------------------------------------------------------------------------
// ntfy
// ---------------------------------------------------------------------------
test("ntfy avisa na 1ª abertura e na aprovação, sem dados do cliente", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  const ntfy = fakeNtfy();
  await view(db, seed.token, { fetchImpl: ntfy.fetchImpl });
  await approve(db, seed.token, { nome: "Maria", observacao: "segredo" }, { fetchImpl: ntfy.fetchImpl });

  assert.equal(ntfy.calls.length, 2);
  for (const call of ntfy.calls) {
    assert.equal(call.url, "https://ntfy.sh/");
    assert.equal(call.body.topic, "loja-teste-x9k2");
    assert.match(call.body.message, /#0001/);
    assert.equal(call.body.click, `https://flow.gumovibetech.com.br/pedidos/${seed.orderId}`);
    assert.doesNotMatch(JSON.stringify(call.body), new RegExp(`Maria|segredo|Mercado Sol|${seed.token}`));
  }
  assert.match(ntfy.calls[0].body.title, /aberto/i);
  assert.match(ntfy.calls[1].body.title, /aprovado/i);
});

test("ntfy fora do ar (erro, HTTP 500 ou travado) não derruba abertura nem aprovação", async () => {
  const failures = [
    async () => {
      throw new Error("rede");
    },
    async () => new Response("", { status: 500 }),
    (_url, init) =>
      new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))),
  ];
  for (const respond of failures) {
    const db = await freshDb();
    const seed = await seedQuote(db);
    const { calls, fetchImpl } = fakeNtfy(respond);
    const options = { fetchImpl, ntfyTimeoutMs: 20 };
    assert.equal((await view(db, seed.token, options)).counted, true);
    assert.equal((await approve(db, seed.token, { nome: "Maria" }, options)).status, 200);
    assert.equal(calls.length, 2);
    assert.equal(orderRow(db, seed.orderId).view_count, 1);
    assert.ok(orderRow(db, seed.orderId).client_approved_at);
  }
});

test("o push vai para depois da resposta quando há `defer`", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  const ntfy = fakeNtfy();
  const tasks = [];
  await view(db, seed.token, { fetchImpl: ntfy.fetchImpl, defer: (task) => tasks.push(task) });
  assert.equal(ntfy.calls.length, 0);
  await tasks[0]();
  assert.equal(ntfy.calls.length, 1);
});

test("sem tópico configurado nada é enviado", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db, { ntfyTopic: null });
  const ntfy = fakeNtfy();
  await view(db, seed.token, { fetchImpl: ntfy.fetchImpl });
  await approve(db, seed.token, { nome: "Maria" }, { fetchImpl: ntfy.fetchImpl });
  assert.equal(ntfy.calls.length, 0);
  assert.equal(await sendNtfy({ topic: "inválido!", title: "t", message: "m" }, { fetchImpl: ntfy.fetchImpl }), false);
  assert.equal(ntfy.calls.length, 0);
});

test("tópico ntfy: normaliza, recusa inválido ou curto e mascara", () => {
  assert.equal(normalizeNtfyTopic(" https://ntfy.sh/loja-abc_123 "), "loja-abc_123");
  assert.equal(normalizeNtfyTopic("loja-abc_123"), "loja-abc_123");
  for (const bad of ["", "curto", "com espaço aqui", "https://evil.com/topico-longo", "a".repeat(65), "loja/../abcdef"]) {
    assert.equal(normalizeNtfyTopic(bad), "", bad);
  }
  assert.equal(maskNtfyTopic("loja-abc_123"), "••••••••123");
  assert.equal(maskNtfyTopic(""), "");
});

// ---------------------------------------------------------------------------
// Isolamento e privacidade
// ---------------------------------------------------------------------------
test("isolamento: abrir e aprovar numa empresa não toca nem avisa a outra", async () => {
  const db = await freshDb();
  const a = await seedQuote(db, { ntfyTopic: "topico-empresa-a" });
  const b = await seedQuote(db, { ntfyTopic: "topico-empresa-b" });
  const beforeB = { ...orderRow(db, b.orderId) };
  const ntfy = fakeNtfy();
  await view(db, a.token, { fetchImpl: ntfy.fetchImpl });
  await approve(db, a.token, { nome: "Maria" }, { fetchImpl: ntfy.fetchImpl });

  assert.deepEqual({ ...orderRow(db, b.orderId) }, beforeB);
  assert.deepEqual([...new Set(ntfy.calls.map((c) => c.body.topic))], ["topico-empresa-a"]);
  const listB = await loadOrdersPage(db, { companyId: b.companyId, status: "aprovados_cliente" });
  assert.equal(listB.total, 0);
  assert.equal(listB.counts.vistos, 0);
  assert.equal(one(db, "SELECT company_id FROM quote_view_hits").company_id, a.companyId);
});

test("dados públicos do link não trazem custo, comissão, ntfy nem hash de IP", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  await approve(db, seed.token, { nome: "Maria" });
  const order = await findPublicOrder(db, seed.token);
  assert.equal(order.client_approved_by, "Maria");
  assert.equal(order.company_whatsapp, "65999990000");
  const keys = Object.keys(order).join(",");
  assert.doesNotMatch(keys, /ntfy|cost|custo|comissao|ip_hash|note|view/);
});

test("rotas públicas usam runtime nodejs e /p mantém noindex e no-referrer", () => {
  for (const route of ["visita", "aprovar"]) {
    const src = readFileSync(new URL(`../app/p/[token]/${route}/route.js`, import.meta.url), "utf8");
    assert.match(src, /export const runtime = "nodejs"/);
    assert.match(src, /export async function POST/);
    assert.doesNotMatch(src, /export (async )?function (GET|HEAD)/);
  }
  const config = readFileSync(new URL("../next.config.js", import.meta.url), "utf8");
  assert.match(config, /source: "\/p\/:token\/:path\*"/);
  assert.match(config, /noindex, nofollow/);
  assert.match(config, /no-referrer/);
});

// ---------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------
test("lista: filtros Vistos e Aprovados pelo cliente, contagens, CSV e URL", async () => {
  const db = await freshDb();
  const seed = await seedQuote(db);
  const approved = await addQuote(db, seed);
  const converted = await addQuote(db, seed);
  await view(db, seed.token);
  await approve(db, approved.token);
  await view(db, converted.token);
  await approve(db, converted.token);
  await convertQuoteToOrderCore(db, { companyId: seed.companyId, orderId: converted.orderId });

  const seen = await loadOrdersPage(db, { companyId: seed.companyId, status: "vistos" });
  assert.deepEqual(seen.rows.map((r) => Number(r.id)), [seed.orderId]);
  assert.equal(Number(seen.rows[0].view_count), 1);
  assert.equal(seen.counts.vistos, 1);
  assert.equal(seen.counts.aprovados_cliente, 1);
  assert.equal(seen.counts.todos, 3);
  const ok = await loadOrdersForExport(db, { companyId: seed.companyId, status: "aprovados_cliente" });
  assert.equal(ok.length, 1);

  assert.equal(parseOrderListParams({ status: "vistos" }).status, "vistos");
  assert.equal(parseOrderListParams({ status: "constructor" }).status, "todos");
  assert.equal(buildOrderListSearch({ status: "aprovados_cliente" }), "?status=aprovados_cliente");
});

test("selo do radar: aprovado > visto > não aberto, só para orçamento", () => {
  const base = { status: "orcamento", view_count: 0, has_share: 1 };
  assert.equal(quoteRadarState(base), "unopened");
  assert.equal(quoteRadarState({ ...base, has_share: 0 }), null, "sem link enviado não há o que abrir");
  assert.equal(quoteRadarState({ ...base, view_count: 2 }), "viewed");
  assert.equal(quoteRadarState({ ...base, view_count: 2, client_approved_at: "2026-12-22 15:00:00" }), "approved");
  assert.equal(quoteRadarState({ ...base, status: "aprovado", view_count: 2 }), null);
});

test("tempo relativo em pt-BR", () => {
  const ago = (ms) => new Date(T0 - ms).toISOString().replace("T", " ").slice(0, 19);
  assert.equal(formatRelativeTime(ago(10_000), T0), "agora há pouco");
  assert.equal(formatRelativeTime(ago(5 * 60_000), T0), "há 5 min");
  assert.equal(formatRelativeTime(ago(3 * 3_600_000), T0), "há 3 h");
  assert.equal(formatRelativeTime(ago(24 * 3_600_000), T0), "há 1 dia");
  assert.equal(formatRelativeTime(ago(72 * 3_600_000), T0), "há 3 dias");
  assert.equal(formatRelativeTime(null, T0), "");
});

test("mensagens prontas de WhatsApp citam o orçamento; sem número da empresa não há link", () => {
  const adjust = buildQuoteAdjustWhatsAppUrl({ companyWhatsapp: "65999990000", numberFormatted: "0012" });
  assert.ok(adjust.startsWith("https://wa.me/5565999990000?text="));
  assert.match(decodeURIComponent(adjust), /orçamento nº 0012/);
  const done = buildQuoteApprovedWhatsAppUrl({
    companyWhatsapp: "5565999990000",
    numberFormatted: "0012",
    approvedBy: "Maria",
  });
  assert.match(decodeURIComponent(done), /5565999990000.*aprovei o orçamento nº 0012.*Maria/i);
  assert.equal(buildQuoteAdjustWhatsAppUrl({ companyWhatsapp: "", numberFormatted: "0012" }), "");
});
