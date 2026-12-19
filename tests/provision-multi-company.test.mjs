// Provisionamento 1-clique (Núcleo → Flow) com várias empresas para o MESMO e-mail
// de dono (v1.11.0), sem perder a idempotência contra cliques duplicados.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema } from "../lib/db.js";
import { handleProvisionTenant, normalizeCompanyName } from "../lib/provision-tenant.js";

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


const TOKEN = "nucleo-sync-token-de-teste-0123456789";
const ENV = { NUCLEO_SYNC_TOKEN: TOKEN, RESEND_API_KEY: "re_test" };
const CNPJ_A = "11.222.333/0001-81";
const CNPJ_B = "04.252.011/0001-10";

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

const one = (db, sql, ...params) => db.sqlite.prepare(sql).get(...params);
const count = (db, sql, ...params) => Number(one(db, sql, ...params).n);

function fakeResend() {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: `email-${calls.length}` }), { status: 200 });
  };
  return { calls, fetchImpl };
}

function provision(db, body, resend) {
  const request = new Request("https://flow.gumovibetech.com.br/api/internal/provision-tenant", {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return handleProvisionTenant(request, { db, env: ENV, fetchImpl: resend.fetchImpl });
}

/** Simula o dono que já criou a senha (login ativo de verdade). */
function setPassword(db, email) {
  db.sqlite.prepare("UPDATE users SET password_hash = 'hash-real' WHERE lower(email) = ?").run(email);
}

test("nome normalizado: sem acento, caixa, pontuação e espaços repetidos", () => {
  assert.equal(normalizeCompanyName("  Padaria  São João LTDA. "), "padaria sao joao ltda");
  assert.equal(normalizeCompanyName("PADARIA SAO-JOAO ltda"), "padaria sao joao ltda");
  assert.notEqual(normalizeCompanyName("Padaria São João"), normalizeCompanyName("Padaria São João 2"));
});

test("mesmo e-mail + CNPJ diferente → 2ª empresa com o MESMO login como dono", async () => {
  const db = await freshDb();
  const resend = fakeResend();

  const first = await provision(db, { tenantName: "Boa Safra Matriz", ownerEmail: "Marina@BoaSafra.com.br", cnpj: CNPJ_A, ai_monthly_limit: 300 }, resend);
  assert.equal(first.status, 201);
  assert.equal(first.body.resolution, "new_owner_new_company");
  assert.equal(first.body.inviteEmailSent, true, "1º provisionamento: convite de senha");
  setPassword(db, "marina@boasafra.com.br");
  const userBefore = one(db, "SELECT id, name, password_hash, active FROM users WHERE email = 'marina@boasafra.com.br'");

  const second = await provision(db, { tenantName: "Boa Safra Filial Sinop", ownerEmail: "marina@boasafra.com.br", ownerName: "Outro Nome", cnpj: CNPJ_B, ai_monthly_limit: 900 }, resend);
  assert.equal(second.status, 201);
  assert.equal(second.body.ok, true);
  assert.equal(second.body.alreadyExisted, false);
  assert.equal(second.body.ownerExisted, true);
  assert.equal(second.body.resolution, "new_company_existing_owner");
  assert.notEqual(second.body.companyId, first.body.companyId, "novo companyId");
  assert.equal(second.body.tenantId, String(second.body.companyId));

  // Um único login, dono das duas empresas, sem nada sobrescrito.
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM users"), 1);
  assert.deepEqual({ ...one(db, "SELECT id, name, password_hash, active FROM users WHERE email = 'marina@boasafra.com.br'") }, { ...userBefore });
  const companies = db.sqlite.prepare("SELECT id, user_id, name, cnpj, ai_monthly_limit FROM companies ORDER BY id").all();
  assert.equal(companies.length, 2);
  assert.deepEqual(companies.map((c) => c.user_id), [userBefore.id, userBefore.id]);
  assert.deepEqual(companies.map((c) => c.cnpj), ["11222333000181", "04252011000110"]);
  assert.equal(Number(companies[0].ai_monthly_limit), 300, "cota da 1ª empresa intocada");
  assert.equal(Number(companies[1].ai_monthly_limit), 900, "ai_monthly_limit aplicado na nova empresa");
  assert.equal(second.body.ai_monthly_limit, 900);

  // E-mail avisando da nova empresa (sem novo convite de senha).
  assert.equal(second.body.companyAccessEmailSent, true);
  assert.equal(second.body.inviteEmailSent, false);
  assert.equal(resend.calls.length, 2);
  assert.match(resend.calls[1].subject, /Nova empresa liberada.*Boa Safra Filial Sinop/);
  assert.match(resend.calls[1].html, /flow\.gumovibetech\.com\.br\/login/);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM password_reset_tokens WHERE purpose = 'invite'"), 1);
});

test("mesmo e-mail + mesmo CNPJ → idempotente (não duplica nem reenvia e-mail), inclusive com clique duplo", async () => {
  const db = await freshDb();
  const resend = fakeResend();
  const body = { tenantName: "Agro Pantanal", ownerEmail: "dono@agropantanal.com.br", cnpj: CNPJ_A, ai_monthly_limit: 500 };

  const [a, b] = await Promise.all([provision(db, body, resend), provision(db, body, resend)]);
  assert.equal(a.body.companyId, b.body.companyId, "dois cliques simultâneos → a mesma empresa");
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies"), 1);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM users"), 1);

  const again = await provision(db, { ...body, cnpj: "11222333000181", tenantName: "Outro nome qualquer" }, resend);
  assert.equal(again.status, 200);
  assert.equal(again.body.alreadyExisted, true);
  assert.equal(again.body.resolution, "same_cnpj");
  assert.equal(again.body.companyId, a.body.companyId);
  assert.equal(again.body.inviteSkippedReason, "already_provisioned");
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies"), 1);
  assert.equal(resend.calls.length, 1, "só o convite do 1º provisionamento");
});

test("sem CNPJ: mesmo e-mail + mesmo nome é idempotente; nome diferente cria 2ª empresa no mesmo login", async () => {
  const db = await freshDb();
  const resend = fakeResend();
  const first = await provision(db, { tenantName: "Padaria São João", ownerEmail: "ana@padaria.com.br" }, resend);
  assert.equal(first.status, 201);
  setPassword(db, "ana@padaria.com.br");

  const same = await provision(db, { tenantName: "  PADARIA sao joao ", ownerEmail: "ANA@padaria.com.br" }, resend);
  assert.equal(same.status, 200);
  assert.equal(same.body.resolution, "same_name");
  assert.equal(same.body.companyId, first.body.companyId);
  assert.equal(same.body.inviteSkippedReason, "already_provisioned");
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies"), 1);

  const other = await provision(db, { tenantName: "Padaria São João 2", ownerEmail: "ana@padaria.com.br" }, resend);
  assert.equal(other.status, 201);
  assert.equal(other.body.resolution, "new_company_existing_owner");
  assert.notEqual(other.body.companyId, first.body.companyId);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies"), 2);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM users"), 1);
  assert.equal(count(db, "SELECT COUNT(DISTINCT user_id) AS n FROM companies"), 1);
  assert.equal(other.body.companyAccessEmailSent, true);
  assert.equal(resend.calls.length, 2);

  // Clique duplo sem CNPJ também não duplica.
  const [x, y] = await Promise.all([
    provision(db, { tenantName: "Padaria Centro", ownerEmail: "ana@padaria.com.br" }, resend),
    provision(db, { tenantName: "Padaria Centro", ownerEmail: "ana@padaria.com.br" }, resend),
  ]);
  assert.equal(x.body.companyId, y.body.companyId);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies"), 3);
});

test("CNPJ novo para empresa do mesmo login criada sem CNPJ e com o mesmo nome → adota (não duplica)", async () => {
  const db = await freshDb();
  const resend = fakeResend();
  const first = await provision(db, { tenantName: "Distribuidora Sol", ownerEmail: "sol@dist.com.br" }, resend);
  const withCnpj = await provision(db, { tenantName: "Distribuidora  SOL", ownerEmail: "sol@dist.com.br", cnpj: CNPJ_B }, resend);
  assert.equal(withCnpj.status, 200);
  assert.equal(withCnpj.body.resolution, "adopted_unnamed_cnpj");
  assert.equal(withCnpj.body.companyId, first.body.companyId);
  assert.equal(one(db, "SELECT cnpj FROM companies WHERE id = ?", first.body.companyId).cnpj, "04252011000110");
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies"), 1);
});

test("e-mail e CNPJ novos → fluxo atual (login + empresa + convite de boas-vindas)", async () => {
  const db = await freshDb();
  const resend = fakeResend();
  const res = await provision(db, { tenantName: "Loja Nova", ownerEmail: "nova@loja.com.br", cnpj: CNPJ_A }, resend);
  assert.equal(res.status, 201);
  assert.equal(res.body.ownerExisted, false);
  assert.equal(res.body.inviteEmailSent, true);
  assert.equal(res.body.companyAccessEmailSent, false);
  assert.match(resend.calls[0].html, /redefinir-senha\?token=/);
  const company = one(db, "SELECT user_id FROM companies WHERE id = ?", res.body.companyId);
  const user = one(db, "SELECT id, password_hash FROM users WHERE email = 'nova@loja.com.br'");
  assert.equal(company.user_id, user.id);
  assert.equal(user.password_hash, "");
});

test("login ainda sem senha que ganha 2ª empresa: sem convite duplicado enquanto o 1º estiver válido", async () => {
  const db = await freshDb();
  const resend = fakeResend();
  await provision(db, { tenantName: "Empresa A", ownerEmail: "semsenha@x.com.br", cnpj: CNPJ_A }, resend);
  const second = await provision(db, { tenantName: "Empresa B", ownerEmail: "semsenha@x.com.br", cnpj: CNPJ_B }, resend);
  assert.equal(second.status, 201);
  assert.equal(second.body.inviteSkippedReason, "pending_invite");
  assert.equal(resend.calls.length, 1, "o convite pendente já dá acesso às duas empresas");
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies WHERE user_id = (SELECT id FROM users WHERE email = 'semsenha@x.com.br')"), 2);
});

test("mesmo CNPJ com outro e-mail continua entrando como dono adicional da empresa existente", async () => {
  const db = await freshDb();
  const resend = fakeResend();
  const first = await provision(db, { tenantName: "Agro X", ownerEmail: "a@agrox.com.br", cnpj: CNPJ_A, sendInviteEmail: false }, resend);
  const second = await provision(db, { tenantName: "Agro X", ownerEmail: "b@agrox.com.br", cnpj: CNPJ_A, sendInviteEmail: false }, resend);
  assert.equal(second.status, 200);
  assert.equal(second.body.companyId, first.body.companyId);
  const member = one(db, "SELECT cu.role FROM company_users cu JOIN users u ON u.id = cu.user_id WHERE u.email = 'b@agrox.com.br'");
  assert.equal(member.role, "dono");
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM companies"), 1);
});
