// Equipe com vários donos e permissões por módulo: regras, migração v16, 403 no
// servidor e contexto da Gumô IA. SQLite real (mesmo contrato do D1), sem mocks de banco.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { handleAuthInvite } from "../lib/auth-email.js";
import { ensureSchema, migrateV16, SCHEMA_VERSION } from "../lib/db.js";
import { buildFlowSnapshot, buildFlowSystemInstruction, runFlowGumoIAChat } from "../lib/gumo-ia.js";
import { loadOrdersPage, withoutRevenue } from "../lib/orders-list.js";
import {
  can,
  canGrant,
  canSeeRevenue,
  denyUnless,
  parseProfile,
  PERMISSION_MODULES,
  resolveAccess,
} from "../lib/permissions.js";
import { listTeam, loadCompanyAccess, updateTeamMember } from "../lib/team.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const MODULES = ["financeiro", "relatorios", "catalogo", "equipe"];

function createD1() {
  const sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  const seen = [];
  function prepare(sql) {
    let params = [];
    const exec = () => {
      seen.push(sql);
      return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } };
    };
    const stmt = {
      bind(...values) {
        params = values.map((v) => (typeof v === "boolean" ? Number(v) : v));
        return stmt;
      },
      first: async () => (seen.push(sql), sqlite.prepare(sql).get(...params) ?? null),
      all: async () => (seen.push(sql), { results: sqlite.prepare(sql).all(...params) }),
      run: async () => exec(),
      exec,
    };
    return stmt;
  }
  return {
    sqlite,
    seen,
    prepare,
    async exec(text) {
      for (const line of String(text).split("\n")) if (line.trim()) sqlite.exec(line);
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s.exec());
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const run = (db, sql, ...params) => Number(db.sqlite.prepare(sql).run(...params).lastInsertRowid);
const one = (db, sql, ...params) => db.sqlite.prepare(sql).get(...params);
const addUser = (db, email, password = "h") =>
  run(db, "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)", email.split("@")[0], email, password);
const addMember = (db, companyId, userId, role = "vendedor", permissions = null) =>
  run(
    db,
    "INSERT INTO company_users (company_id, user_id, role, permissions) VALUES (?, ?, ?, ?)",
    companyId, userId, role, permissions && JSON.stringify(permissions),
  );

async function team() {
  const db = createD1();
  await ensureSchema(db, {});
  const t = {
    db,
    owner: addUser(db, "titular@a.com"),
    partner: addUser(db, "socio@a.com"),
    seller: addUser(db, "vendedor@a.com"),
    manager: addUser(db, "gerente@a.com"),
    otherOwner: addUser(db, "dono@b.com"),
  };
  t.companyId = run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Loja A')", t.owner);
  t.otherCompanyId = run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Loja B')", t.otherOwner);
  addMember(db, t.companyId, t.seller);
  addMember(db, t.companyId, t.manager, "personalizado", ["equipe", "catalogo"]);
  addMember(db, t.otherCompanyId, t.seller);
  t.update = (actorId, userId, change, companyId = t.companyId) =>
    updateTeamMember(db, { actorId, companyId, userId, ...change });
  t.access = (userId, companyId = t.companyId) => loadCompanyAccess(db, { userId, companyId });
  t.addPartner = () => addMember(db, t.companyId, t.partner, "dono");
  return t;
}

// ---------------------------------------------------------------------------
// Regras puras
// ---------------------------------------------------------------------------
test("perfis: dono tem tudo, vendedor nenhum módulo extra, personalizado só o que foi ligado", () => {
  assert.deepEqual(PERMISSION_MODULES.map((m) => m.id), MODULES);
  const owner = resolveAccess({ role: "dono" });
  const seller = resolveAccess({ role: "vendedor", permissions: '["financeiro"]' });
  const custom = resolveAccess({ role: "personalizado", permissions: '["financeiro"]' });
  for (const id of [...MODULES, "configuracoes"]) {
    assert.equal(can(owner, id), true, id);
    assert.equal(can(seller, id), false, id);
    assert.equal(can(custom, id), id === "financeiro", id);
    assert.equal(can(null, id), false, id);
  }
  assert.equal(can(owner, "inexistente"), false);
});

test("perfis: papel desconhecido ou permissões corrompidas nunca liberam módulo", () => {
  for (const input of [
    { role: "admin", permissions: '["financeiro"]' },
    { role: "personalizado", permissions: "{quebrado" },
    { role: "personalizado", permissions: '{"financeiro":true}' },
    { role: "personalizado", permissions: '["configuracoes","tudo"]' },
    { role: "personalizado", permissions: null },
  ]) {
    const access = resolveAccess(input);
    for (const id of [...MODULES, "configuracoes"]) assert.equal(can(access, id), false, JSON.stringify(input));
  }
});

test("perfil enviado pela tela: valida papel e módulos, e personalizado vazio vira vendedor", () => {
  assert.deepEqual(parseProfile({ role: "dono", permissions: ["financeiro"] }), { role: "dono", permissions: [] });
  assert.deepEqual(parseProfile({ role: "personalizado", permissions: ["equipe", "financeiro", "equipe"] }), {
    role: "personalizado",
    permissions: ["financeiro", "equipe"],
  });
  assert.deepEqual(parseProfile({ role: "personalizado", permissions: [] }), { role: "vendedor", permissions: [] });
  for (const bad of [{}, { role: "admin" }, { role: "personalizado", permissions: ["configuracoes"] }, { role: "personalizado", permissions: "financeiro" }]) {
    assert.equal(parseProfile(bad), null, JSON.stringify(bad));
  }
});

test("conceder: só dono cria dono, e quem gerencia equipe não dá mais do que tem", () => {
  const owner = resolveAccess({ role: "dono" });
  const manager = resolveAccess({ role: "personalizado", permissions: ["equipe", "catalogo"] });
  const partner = { role: "dono", permissions: [] };
  const finance = { role: "personalizado", permissions: ["financeiro"] };
  const catalog = { role: "personalizado", permissions: ["catalogo"] };
  assert.equal(canGrant(owner, partner), true);
  assert.equal(canGrant(manager, partner), false);
  assert.equal(canGrant(manager, finance), false);
  assert.equal(canGrant(manager, catalog), true);
});

test("403: resposta real para quem não tem o módulo e nada para quem tem", async () => {
  const finance = resolveAccess({ role: "personalizado", permissions: ["financeiro"] });
  for (const access of [null, resolveAccess({ role: "vendedor" }), finance]) {
    const response = denyUnless(access, "relatorios");
    assert.equal(response.status, 403);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.match(await response.text(), /não tem acesso/);
  }
  assert.equal(denyUnless(finance, "financeiro"), null);
  assert.equal(denyUnless(finance, "configuracoes").status, 403);
});

// ---------------------------------------------------------------------------
// Migração v16
// ---------------------------------------------------------------------------
test("migração v16: donos seguem donos, vendedores seguem vendedores, todos ativos", async () => {
  const db = createD1();
  await ensureSchema(db, {});
  // Volta o banco ao formato da v15, com gente dentro.
  db.sqlite.exec("ALTER TABLE company_users DROP COLUMN permissions");
  db.sqlite.exec("ALTER TABLE company_users DROP COLUMN active");
  const [owner, partner, seller] = ["o@a.com", "s@a.com", "v@a.com"].map((email) => addUser(db, email));
  const companyId = run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Loja')", owner);
  run(db, "INSERT INTO company_users (company_id, user_id, role) VALUES (?, ?, 'dono')", companyId, partner);
  run(db, "INSERT INTO company_users (company_id, user_id) VALUES (?, ?)", companyId, seller);
  run(db, "UPDATE app_meta SET value = '15' WHERE key = 'schema_version'");

  await ensureSchema(db, {});
  await migrateV16(db); // repetir não pode falhar

  assert.ok(SCHEMA_VERSION >= 16);
  const roles = {};
  for (const [name, userId] of Object.entries({ owner, partner, seller })) {
    roles[name] = await loadCompanyAccess(db, { userId, companyId });
  }
  assert.deepEqual([roles.owner.role, roles.partner.role, roles.seller.role], ["dono", "dono", "vendedor"]);
  assert.equal(can(roles.partner, "financeiro"), true);
  assert.equal(can(roles.seller, "financeiro"), false);
  assert.ok((await listTeam(db, companyId)).every((person) => person.active));
});

// ---------------------------------------------------------------------------
// Edição de perfil
// ---------------------------------------------------------------------------
test("editar: dono promove a sócio e liga módulos; o acesso muda só nesta empresa", async () => {
  const t = await team();
  assert.equal((await t.update(t.owner, t.seller, { role: "personalizado", permissions: ["financeiro"] })).status, 200);
  assert.deepEqual((await t.access(t.seller)).permissions, ["financeiro"]);
  assert.equal(can(await t.access(t.seller, t.otherCompanyId), "financeiro"), false);

  assert.equal((await t.update(t.owner, t.seller, { role: "dono" })).status, 200);
  const access = await t.access(t.seller);
  assert.equal(access.role, "dono");
  assert.equal(can(access, "configuracoes"), true);
});

test("editar: 403 para vendedor, desativado, dono de outra loja e anônimo", async () => {
  const t = await team();
  await t.update(t.owner, t.manager, { active: false });
  for (const actorId of [t.seller, t.manager, t.otherOwner, 0, null]) {
    const result = await t.update(actorId, t.seller, { role: "dono" });
    assert.equal(result.status, 403, String(actorId));
  }
  assert.equal((await t.access(t.seller)).role, "vendedor");
  assert.equal((await t.update(t.owner, t.otherOwner, { role: "vendedor" })).status, 404);
  assert.equal((await t.update(t.owner, t.seller, { role: "admin" })).status, 400);
  assert.equal((await t.update(t.owner, t.seller, {})).status, 400);
});

test("gerente de equipe: edita vendedor dentro do que tem, sem escalar o próprio acesso", async () => {
  const t = await team();
  t.addPartner();
  const other = addUser(t.db, "caixa@a.com");
  addMember(t.db, t.companyId, other, "personalizado", ["financeiro"]);

  assert.equal((await t.update(t.manager, t.seller, { role: "personalizado", permissions: ["catalogo"] })).status, 200);
  const refused = [
    [t.seller, { role: "dono" }],
    [t.seller, { role: "personalizado", permissions: ["financeiro"] }],
    [t.manager, { role: "dono" }],
    [t.manager, { active: false }],
    [t.partner, { role: "vendedor" }],
    [t.owner, { active: false }],
    [other, { role: "vendedor" }],
    [other, { active: false }],
  ];
  for (const [userId, change] of refused) {
    assert.equal((await t.update(t.manager, userId, change)).status, 403, JSON.stringify([userId, change]));
  }
});

// ---------------------------------------------------------------------------
// Último dono
// ---------------------------------------------------------------------------
test("último dono: não consegue se desativar nem rebaixar o próprio acesso", async () => {
  const t = await team();
  for (const change of [{ active: false }, { role: "vendedor" }, { role: "personalizado", permissions: MODULES }]) {
    const result = await t.update(t.owner, t.owner, change);
    assert.equal(result.status, 409);
    assert.match(result.body.error, /último dono/i);
  }
  assert.equal((await t.access(t.owner)).role, "dono");
});

test("último dono: sócio desativado ou que nunca entrou não conta como dono ativo", async () => {
  for (const state of ["desativado", "pendente"]) {
    const t = await team();
    t.addPartner();
    if (state === "desativado") await t.update(t.owner, t.partner, { active: false });
    else run(t.db, "UPDATE users SET password_hash = '' WHERE id = ?", t.partner);
    assert.equal((await t.update(t.owner, t.owner, { role: "vendedor" })).status, 409, state);
  }
});

test("com sócio ativo, o titular pode sair: a titularidade passa e a empresa segue com dono", async () => {
  const t = await team();
  t.addPartner();
  const result = await t.update(t.owner, t.owner, { role: "vendedor" });
  assert.equal(result.status, 200);
  assert.equal(one(t.db, "SELECT user_id FROM companies WHERE id = ?", t.companyId).user_id, t.partner);
  assert.equal((await t.access(t.partner)).role, "dono");
  assert.equal((await t.access(t.owner)).role, "vendedor");
  // Agora o sócio é o último dono.
  assert.equal((await t.update(t.partner, t.partner, { active: false })).status, 409);
});

test("sócio não derruba o titular, e titular tira o sócio", async () => {
  const t = await team();
  t.addPartner();
  assert.equal((await t.update(t.partner, t.owner, { role: "vendedor" })).status, 403);
  assert.equal((await t.update(t.partner, t.owner, { active: false })).status, 403);
  assert.equal((await t.update(t.owner, t.partner, { role: "vendedor" })).status, 200);
});

test("dois donos saindo ao mesmo tempo: a empresa continua com um dono", async () => {
  const t = await team();
  t.addPartner();
  await Promise.all([
    t.update(t.owner, t.owner, { active: false }),
    t.update(t.partner, t.partner, { active: false }),
  ]);
  const owners = (await listTeam(t.db, t.companyId)).filter((p) => p.active && p.role === "dono");
  assert.ok(owners.length >= 1);
});

// ---------------------------------------------------------------------------
// Desativar e reativar
// ---------------------------------------------------------------------------
test("desativar corta o acesso só nesta empresa; reativar devolve o mesmo perfil", async () => {
  const t = await team();
  await t.update(t.owner, t.seller, { role: "personalizado", permissions: ["relatorios"] });
  assert.equal((await t.update(t.owner, t.seller, { active: false })).status, 200);
  assert.equal(await t.access(t.seller), null);
  assert.equal((await t.access(t.seller, t.otherCompanyId)).role, "vendedor");
  assert.equal((await listTeam(t.db, t.companyId)).find((p) => p.id === t.seller).active, false);

  assert.equal((await t.update(t.owner, t.seller, { active: true })).status, 200);
  assert.deepEqual((await t.access(t.seller)).permissions, ["relatorios"]);
});

test("desativado: todas as consultas de vínculo com a empresa exigem membro ativo", () => {
  assert.equal((read("lib/company.js").match(/m\.active = 1/g) || []).length, 2);
  for (const file of ["lib/quote-radar.js", "lib/provision-tenant.js"]) assert.match(read(file), /m\.active = 1/, file);
});

// ---------------------------------------------------------------------------
// Convite com perfil
// ---------------------------------------------------------------------------
function invite(t, actorId, actorAccess, email, profile = {}) {
  return handleAuthInvite({
    db: t.db,
    actor: { id: actorId, isOwner: false },
    email,
    name: "Nova Pessoa",
    companyId: t.companyId,
    canManageTargetCompany: can(actorAccess, "equipe"),
    actorAccess,
    ...profile,
    origin: "https://flow.gumovibetech.com.br",
    env: {},
    fetchImpl: async () => { throw new Error("sem rede no teste"); },
  });
}
const roleOf = async (t, email) => (await listTeam(t.db, t.companyId)).find((p) => p.email === email);

test("convite: dono convida sócio e personalizado; sem perfil, entra como vendedor", async () => {
  const t = await team();
  const access = await t.access(t.owner);
  assert.equal((await invite(t, t.owner, access, "novo-socio@a.com", { role: "dono" })).status, 200);
  assert.equal((await invite(t, t.owner, access, "caixa@a.com", { role: "personalizado", permissions: ["financeiro"] })).status, 200);
  assert.equal((await invite(t, t.owner, access, "simples@a.com")).status, 200);
  assert.equal((await roleOf(t, "novo-socio@a.com")).role, "dono");
  assert.deepEqual((await roleOf(t, "caixa@a.com")).permissions, ["financeiro"]);
  assert.equal((await roleOf(t, "simples@a.com")).role, "vendedor");
});

test("convite: 403 para vendedor e para gerente que tenta criar dono ou dar mais do que tem", async () => {
  const t = await team();
  const cases = [
    [t.seller, {}],
    [t.manager, { role: "dono" }],
    [t.manager, { role: "personalizado", permissions: ["financeiro"] }],
  ];
  for (const [actorId, profile] of cases) {
    const result = await invite(t, actorId, await t.access(actorId), "alvo@a.com", profile);
    assert.equal(result.status, 403);
  }
  assert.equal((await invite(t, t.owner, await t.access(t.owner), "alvo@a.com", { role: "admin" })).status, 400);
  assert.equal(one(t.db, "SELECT id FROM users WHERE email = 'alvo@a.com'"), undefined, "nenhum login criado");
});

test("convite para quem está desativado na loja orienta a reativar, sem token nem reativação", async () => {
  const t = await team();
  await t.update(t.owner, t.seller, { active: false });
  const result = await invite(t, t.owner, await t.access(t.owner), "vendedor@a.com");
  assert.equal(result.status, 409);
  assert.match(result.body.error, /reativ/i);
  assert.equal(await t.access(t.seller), null);
  assert.equal(one(t.db, "SELECT COUNT(*) AS n FROM password_reset_tokens").n, 0);
});

// ---------------------------------------------------------------------------
// Gumô IA e faturamento
// ---------------------------------------------------------------------------
async function salesDb() {
  const t = await team();
  const clientId = run(t.db, "INSERT INTO clients (company_id, name) VALUES (?, 'Padaria Central')", t.companyId);
  const productId = run(
    t.db,
    "INSERT INTO products (company_id, name, code, category, unit, price_cents, cost_cents, stock, min_stock) VALUES (?, 'Lanterna', 'L1', 'Geral', 'un', 8900, 4321, 0, 5)",
    t.companyId,
  );
  const add = (number, status, cents) =>
    run(
      t.db,
      "INSERT INTO orders (company_id, client_id, number, status, total_cents) VALUES (?, ?, ?, ?, ?)",
      t.companyId, clientId, number, status, cents,
    );
  const sold = add(1, "entregue", 7654321);
  add(2, "orcamento", 12345);
  run(
    t.db,
    "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES (?, ?, 'Lanterna', 'un', 86, 8900)",
    sold, productId,
  );
  return t;
}

// O que realmente sai do servidor para a Gemini.
async function sentToAi(t, access) {
  let sent = "";
  await runFlowGumoIAChat({
    message: "Quanto a empresa faturou este mês?",
    db: t.db,
    companyId: t.companyId,
    userEmail: "x@a.com",
    userRole: access?.role,
    permissions: access?.permissions,
    env: { GEMINI_API_KEY: "chave-de-teste", GUMO_IA_ENABLED: "true" },
    fetchImpl: async (_url, init) => {
      sent = String(init.body);
      return Response.json({ outputs: [{ type: "text", text: "ok" }] });
    },
  });
  assert.ok(sent.length > 100, "a chamada à IA precisa ter acontecido");
  return sent;
}

test("Gumô IA: vendedor sem permissão financeira não recebe faturamento", async () => {
  const t = await salesDb();
  t.db.seen.length = 0;
  const sent = await sentToAi(t, await t.access(t.seller));
  for (const leak of [/76\.543,21/, /7654321/, /ticket médio R\$/i, /totalizando/i, /Top clientes/i, /Top produtos/i, /4321/]) {
    assert.doesNotMatch(sent, leak);
  }
  assert.match(sent, /não tem acesso a Relatórios nem ao Financeiro/);
  // O trabalho do vendedor continua: orçamentos em aberto e estoque.
  assert.match(sent, /123,45/);
  assert.match(sent, /Lanterna/);
  // Nem chega a consultar os totais no banco.
  assert.equal(t.db.seen.filter((sql) => /SUM\((o\.)?total_cents\)/.test(sql)).length, 0);
});

test("Gumô IA: sem papel definido, o padrão é não enviar faturamento", async () => {
  const t = await salesDb();
  assert.doesNotMatch(await sentToAi(t, null), /76\.543,21/);
  const snapshot = await buildFlowSnapshot(t.db, { companyId: t.companyId });
  assert.doesNotMatch(buildFlowSystemInstruction(snapshot), /76\.543,21/);
});

test("Gumô IA: dono e quem tem Relatórios ou Financeiro recebem o faturamento; catálogo sozinho não", async () => {
  const t = await salesDb();
  assert.match(await sentToAi(t, await t.access(t.owner)), /76\.543,21/);
  for (const [id, expected] of [["relatorios", true], ["financeiro", true], ["catalogo", false], ["equipe", false]]) {
    const access = resolveAccess({ role: "personalizado", permissions: [id] });
    assert.equal(canSeeRevenue(access), expected, id);
    assert.equal(/76\.543,21/.test(await sentToAi(t, access)), expected, id);
  }
});

test("lista de pedidos: sem permissão, os valores somados da empresa não saem do servidor", async () => {
  const t = await salesDb();
  const { kpis } = await loadOrdersPage(t.db, { companyId: t.companyId, status: "todos", q: "", page: 1 });
  assert.equal(kpis.aprCents, 7654321);
  const visible = withoutRevenue(kpis);
  assert.doesNotMatch(JSON.stringify(visible), /7654321|12345|Cents/);
  assert.equal(visible.aprCount, kpis.aprCount);
  assert.match(read("app/(app)/pedidos/page.js"), /canSeeRevenue\(access\) \? pageData\.kpis : withoutRevenue\(pageData\.kpis\)/);
});

// ---------------------------------------------------------------------------
// Rotas e telas usam a permissão certa
// ---------------------------------------------------------------------------
test("rotas: arquivos restritos respondem 403 antes de ler os dados", () => {
  for (const [file, module] of [
    ["app/(app)/relatorios/export/route.js", "relatorios"],
    ["app/(app)/conta/backup/route.js", "configuracoes"],
  ]) {
    const source = read(file);
    const guard = source.indexOf(`denyUnless(await getCompanyAccess(user, company.id), "${module}")`);
    assert.ok(guard > 0, file);
    assert.ok(guard < source.indexOf("SELECT"), file);
  }
  assert.match(read("lib/product-ai-request.js"), /canUseModule\(user\.id, company\.id, "catalogo"\)[\s\S]{0,260}403/);
});

test("ações e telas: cada módulo confere a própria permissão no servidor", () => {
  const count = (file, module) => (read(file).match(new RegExp(`canUseModule\\(user\\.id, company\\.id, "${module}"\\)`, "g")) || []).length;
  assert.equal(count("app/(app)/financeiro/actions.js", "financeiro"), 2);
  assert.equal(count("app/(app)/catalogo/actions.js", "catalogo"), 5);
  assert.equal(count("app/(app)/catalogo/catalogo-online/actions.js", "catalogo"), 2);
  assert.equal(count("app/(app)/importar/actions.js", "catalogo"), 1);
  for (const [file, module] of [["financeiro", "financeiro"], ["relatorios", "relatorios"], ["equipe", "equipe"]]) {
    assert.match(read(`app/(app)/${file}/page.js`), new RegExp(`if \\(!can\\(access, "${module}"\\)\\) redirect\\("/pedidos"\\)`), file);
  }
});

test("menus: cada item restrito depende da permissão do próprio módulo", () => {
  const sidebar = read("app/(app)/sidebar-nav.js");
  for (const [module, href] of [["relatorios", '"/relatorios"'], ["financeiro", '"/financeiro"'], ["equipe", '"/equipe"'], ["configuracoes", "{ACCOUNT_COMPANY_HREF}"]]) {
    const at = sidebar.indexOf(`{modules.${module} && (`);
    assert.ok(at > 0, module);
    assert.ok(sidebar.slice(at, at + 160).includes(`href=${href}`), module);
  }
  assert.match(read("app/(app)/nav.js"), /modules\.relatorios \? \[reportLink\]/);
  assert.match(read("app/(app)/layout.js"), /dueReceivables = modules\.financeiro \?/);
});
