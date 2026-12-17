import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleAuthInvite } from "../lib/auth-email.js";
import { DEFAULT_APP_ORIGIN, getOAuthRequestOrigin, getRequestOrigin } from "../lib/auth-session-core.js";
import { resolveSeedPlan, SEED_ADMIN_EMAIL, seedAdminAccount } from "../lib/seed-admin.js";
import { verifyPassword } from "../lib/password.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Mock D1 mínimo que registra TODO SQL executado, para provar o que NÃO aconteceu.
 */
function createMockDb({ users = [], companies = [], companyUsers = [] } = {}) {
  const tokens = [];
  const log = [];
  let nextUserId = Math.max(0, ...users.map((u) => u.id)) + 1;

  function prepare(rawSql) {
    const sql = rawSql.replace(/\s+/g, " ").trim();
    let bound = [];
    const stmt = {
      bind(...args) {
        bound = args;
        return stmt;
      },
      async first() {
        log.push({ sql, bound, op: "first" });
        if (sql.includes("FROM users WHERE lower(email) = ?") || sql.includes("FROM users WHERE email = ?")) {
          return users.find((u) => u.email === String(bound[0]).toLowerCase()) || null;
        }
        if (sql.includes("FROM companies WHERE id = ? AND archived_at IS NULL")) {
          return companies.find((c) => c.id === Number(bound[0]) && !c.archived_at) || null;
        }
        if (sql.includes("FROM companies WHERE id = ? AND user_id = ?")) {
          return companies.find((c) => c.id === Number(bound[0]) && c.user_id === Number(bound[1])) || null;
        }
        if (sql.includes("FROM company_users WHERE company_id = ? AND user_id = ?")) {
          return (
            companyUsers.find((m) => m.company_id === Number(bound[0]) && m.user_id === Number(bound[1])) || null
          );
        }
        return null;
      },
      async run() {
        log.push({ sql, bound, op: "run" });
        if (sql.startsWith("INSERT INTO users")) {
          const [name, email, password_hash = ""] = bound;
          if (users.some((u) => u.email === email.toLowerCase())) return { meta: { changes: 0 } };
          users.push({ id: nextUserId++, name, email: email.toLowerCase(), password_hash, active: 1 });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT OR IGNORE INTO company_users")) {
          const [company_id, user_id] = bound;
          if (!companyUsers.some((m) => m.company_id === company_id && m.user_id === user_id)) {
            companyUsers.push({ company_id, user_id, role: "vendedor" });
          }
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT INTO password_reset_tokens")) {
          tokens.push(bound);
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE users SET active = 1")) {
          const u = users.find((x) => x.id === Number(bound[0]));
          if (u) u.active = 1;
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 0 } };
      },
    };
    return stmt;
  }

  return { prepare, state: { users, companies, companyUsers, tokens, log } };
}

function noFetch() {
  throw new Error("Nenhum e-mail deveria ser enviado neste cenário.");
}

// ---------------------------------------------------------------------------
// F-P0-1 — seed sem senha padrão e sem dados demo em produção
// ---------------------------------------------------------------------------

test("F-P0-1: sem SEED_PASSWORD o seed não cria admin@vendafacil.com", async () => {
  for (const env of [{}, { NODE_ENV: "production" }, { SEED_PASSWORD: "" }, { SEED_PASSWORD: "curta1" }]) {
    assert.equal(resolveSeedPlan(env).createAdmin, false, JSON.stringify(env));

    const db = createMockDb();
    let callbackCalled = false;
    const result = await seedAdminAccount(db, env, {
      onCreated: () => {
        callbackCalled = true;
      },
    });
    assert.equal(result.created, false);
    assert.equal(db.state.users.length, 0, "Nenhum usuário pode ser criado");
    assert.equal(callbackCalled, false, "Nenhum dado demo pode ser semeado");
    assert.ok(!db.state.log.some((entry) => entry.sql.startsWith("INSERT INTO users")));
  }
});

test("F-P0-1: com SEED_PASSWORD cria o admin com a senha informada e sem dados demo em produção", async () => {
  const db = createMockDb();
  const calls = [];
  const result = await seedAdminAccount(
    db,
    { SEED_PASSWORD: "SenhaForte2026", NODE_ENV: "production" },
    { onCreated: (info) => calls.push(info) },
  );

  assert.equal(result.created, true);
  assert.equal(result.demoData, false, "Produção não recebe clientes/produtos/pedidos demo");
  assert.deepEqual(calls, [{ demoData: false }]);
  const admin = db.state.users.find((u) => u.email === SEED_ADMIN_EMAIL);
  assert.ok(admin);
  assert.equal(await verifyPassword("SenhaForte2026", admin.password_hash), true);
  assert.equal(await verifyPassword("lanterna123", admin.password_hash), false);

  // Opt-in explícito para dados demo em produção; fora de produção é o padrão.
  assert.equal(resolveSeedPlan({ SEED_PASSWORD: "SenhaForte2026", NODE_ENV: "production", SEED_DEMO_DATA: "1" }).demoData, true);
  assert.equal(resolveSeedPlan({ SEED_PASSWORD: "SenhaForte2026", NODE_ENV: "development" }).demoData, true);

  // Idempotente: admin já existente não é recriado.
  const again = await seedAdminAccount(db, { SEED_PASSWORD: "SenhaForte2026" });
  assert.equal(again.created, false);
  assert.equal(db.state.users.length, 1);
});

test("F-P0-1: a senha padrão 'lanterna123' não existe mais em nenhum arquivo de código", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (["node_modules", ".next", ".open-next", ".git", ".wrangler", "tests"].includes(entry)) continue;
      const full = path.join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (/\.(m?js|jsx|ts|tsx|jsonc?|sql)$/.test(entry) && readFileSync(full, "utf8").includes("lanterna123")) {
        offenders.push(path.relative(ROOT, full));
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(offenders, []);
});

// ---------------------------------------------------------------------------
// F-P0-2 — origem fixa, imune a host forjado
// ---------------------------------------------------------------------------

test("F-P0-2: X-Forwarded-Host / Host forjados nunca viram a origem dos links", () => {
  const forged = new Request("https://atacante.example/api/auth/forgot-password", {
    method: "POST",
    headers: {
      host: "atacante.example",
      "x-forwarded-host": "evil.example.com",
      "x-forwarded-proto": "http",
      forwarded: "host=evil.example.com;proto=http",
    },
  });

  assert.equal(getRequestOrigin(forged, {}), DEFAULT_APP_ORIGIN);
  assert.equal(DEFAULT_APP_ORIGIN, "https://flow.gumovibetech.com.br");
  assert.equal(
    getRequestOrigin(forged, { APP_ORIGIN: "https://flow.gumovibetech.com.br/" }),
    "https://flow.gumovibetech.com.br",
  );
  assert.equal(
    getRequestOrigin(forged, { APP_ORIGIN: "https://homolog.gumovibetech.com.br" }),
    "https://homolog.gumovibetech.com.br",
  );

  // APP_ORIGIN inválido cai no fallback estrito (nunca no cabeçalho do cliente).
  for (const bad of ["http://flow.gumovibetech.com.br", "https://x.com/caminho", "javascript:alert(1)", "lixo", "https://u:p@x.com"]) {
    assert.equal(getRequestOrigin(forged, { APP_ORIGIN: bad }), DEFAULT_APP_ORIGIN, bad);
  }
});

test("F-P0-2: forgot-password e invite não usam cabeçalhos do cliente; OAuth mantém origem da requisição", () => {
  const core = readFileSync(path.join(ROOT, "lib/auth-session-core.js"), "utf8");
  const fnStart = core.indexOf("export function getRequestOrigin");
  const fnBody = core.slice(fnStart, core.indexOf("\n}\n", fnStart));
  assert.ok(!/x-forwarded-host|headers/i.test(fnBody), "getRequestOrigin não pode ler cabeçalhos");

  const oauthRequest = new Request("https://flow.gumovibetech.com.br/api/auth/google/callback?code=1", {
    headers: { "x-forwarded-host": "evil.example.com" },
  });
  assert.equal(getOAuthRequestOrigin(oauthRequest), "https://flow.gumovibetech.com.br");
});

// ---------------------------------------------------------------------------
// F-P0-3 — convite para e-mail já existente
// ---------------------------------------------------------------------------

function crossTenantFixture({ victimActive = 1 } = {}) {
  return createMockDb({
    users: [
      { id: 1, name: "Dono Plataforma", email: "dono@gumovibetech.com.br", active: 1, is_owner: 1 },
      { id: 2, name: "Admin Empresa A", email: "admin@empresa-a.com.br", active: 1 },
      { id: 3, name: "Vítima Empresa B", email: "vitima@empresa-b.com.br", active: victimActive },
    ],
    companies: [
      { id: 10, user_id: 2, name: "Empresa A", archived_at: null },
      { id: 20, user_id: 3, name: "Empresa B", archived_at: null },
    ],
  });
}

function assertNoTokenNoReactivation(db) {
  assert.equal(db.state.tokens.length, 0, "Nenhum token de redefinição pode ser gerado");
  assert.ok(
    !db.state.log.some((e) => /password_reset_tokens/.test(e.sql) && e.op === "run"),
    "Nenhuma escrita em password_reset_tokens",
  );
  assert.ok(!db.state.log.some((e) => e.sql.startsWith("UPDATE users SET active")), "Usuário não pode ser reativado");
}

test("F-P0-3: admin de outra empresa convidando e-mail existente recebe 409 sem token, sem inviteUrl e sem vínculo", async () => {
  const db = crossTenantFixture();
  const result = await handleAuthInvite({
    db,
    actor: { id: 2, isOwner: false },
    email: "VITIMA@empresa-b.com.br",
    companyId: 10,
    canManageTargetCompany: true,
    origin: "https://evil.example.com",
    env: { RESEND_API_KEY: "re_test" },
    fetchImpl: noFetch,
  });

  assert.equal(result.status, 409);
  assert.equal(result.body.inviteUrl, undefined);
  assert.ok(!JSON.stringify(result.body).includes("token="));
  assertNoTokenNoReactivation(db);
  assert.equal(db.state.companyUsers.length, 0, "Admin comum não pode vincular conta existente");
});

test("F-P0-3: usuário desativado de outra empresa não é reativado por convite", async () => {
  const db = crossTenantFixture({ victimActive: 0 });
  const result = await handleAuthInvite({
    db,
    actor: { id: 2, isOwner: false },
    email: "vitima@empresa-b.com.br",
    companyId: 10,
    canManageTargetCompany: true,
    origin: DEFAULT_APP_ORIGIN,
    fetchImpl: noFetch,
  });

  assert.equal(result.status, 409);
  assertNoTokenNoReactivation(db);
  assert.equal(db.state.users.find((u) => u.id === 3).active, 0);
});

test("F-P0-3: dono da plataforma só vincula a conta existente — sem token, sem reativação e sem inviteUrl", async () => {
  const db = crossTenantFixture({ victimActive: 0 });
  const result = await handleAuthInvite({
    db,
    actor: { id: 1, isOwner: true },
    email: "vitima@empresa-b.com.br",
    companyId: 10,
    origin: DEFAULT_APP_ORIGIN,
    env: { RESEND_API_KEY: "re_test" },
    fetchImpl: noFetch,
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.linked, true);
  assert.equal(result.body.existingUser, true);
  assert.equal(result.body.inviteUrl, undefined);
  assert.equal(result.body.emailSent, false);
  assertNoTokenNoReactivation(db);
  assert.deepEqual(db.state.companyUsers, [{ company_id: 10, user_id: 3, role: "vendedor" }]);
  assert.equal(db.state.users.find((u) => u.id === 3).active, 0);
});

test("F-P0-3: reenviar convite para quem já é da empresa não gera link de senha", async () => {
  const db = crossTenantFixture();
  db.state.companyUsers.push({ company_id: 10, user_id: 3, role: "vendedor" });
  const result = await handleAuthInvite({
    db,
    actor: { id: 2, isOwner: false },
    email: "vitima@empresa-b.com.br",
    companyId: 10,
    canManageTargetCompany: true,
    origin: DEFAULT_APP_ORIGIN,
    fetchImpl: noFetch,
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.inviteUrl, undefined);
  assertNoTokenNoReactivation(db);
});

test("F-P0-3: inviteUrl só é devolvido quando um usuário NOVO acabou de ser criado", async () => {
  const db = crossTenantFixture();
  const result = await handleAuthInvite({
    db,
    actor: { id: 2, isOwner: false },
    email: "novo@empresa-a.com.br",
    name: "Pessoa Nova",
    companyId: 10,
    canManageTargetCompany: true,
    origin: DEFAULT_APP_ORIGIN,
    env: {}, // sem RESEND_API_KEY: o link volta para cópia manual
  });

  assert.equal(result.status, 200);
  assert.match(result.body.inviteUrl, /^https:\/\/flow\.gumovibetech\.com\.br\/redefinir-senha\?token=[0-9a-f]+$/);
  assert.equal(db.state.tokens.length, 1);
  assert.ok(db.state.users.some((u) => u.email === "novo@empresa-a.com.br"));
});
