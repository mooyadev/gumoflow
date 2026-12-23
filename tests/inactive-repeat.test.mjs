// Radar de clientes inativos + repetir pedido em 1 clique (v1.20.0, ADR-023).
// SQLite real (node:sqlite) no formato do D1.
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import {
  contactedLabel,
  countInactiveClients,
  loadInactiveClients,
  loadLastValidOrder,
  parseInactiveParams,
  registerClientContact,
} from "../lib/inactive-clients.js";
import { parseRepeatNotice, repeatLastOrderCore, repeatOrderCore } from "../lib/order-repeat.js";
import { convertQuoteToOrderCore, createOrderCore } from "../lib/order-workflow.js";
import { saveClientPriceRule } from "../lib/pricing.js";
import { buildReactivationWhatsAppUrl } from "../lib/whatsapp.js";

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
const count = (db, table) => Number(one(db, `SELECT COUNT(*) AS n FROM ${table}`).n);

const NOW = Date.parse("2026-12-22T15:00:00Z");
const DAY = 86_400_000;
const daysAgo = (days) => new Date(NOW - days * DAY).toISOString().replace("T", " ").slice(0, 19);

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

let seq = 0;
function seedCompany(db, name = "Loja Sol") {
  seq += 1;
  const userId = Number(
    run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", `dono${seq}@loja.com.br`)
      .lastInsertRowid,
  );
  const companyId = Number(run(db, "INSERT INTO companies (user_id, name) VALUES (?, ?)", userId, name).lastInsertRowid);
  return { userId, companyId };
}

function addClient(db, companyId, name, { active = 1, phone = "(65) 99999-0000" } = {}) {
  return Number(
    run(db, "INSERT INTO clients (company_id, name, phone, active) VALUES (?, ?, ?, ?)", companyId, name, phone, active)
      .lastInsertRowid,
  );
}

function addProduct(db, companyId, name, priceCents, { stock = 100 } = {}) {
  seq += 1;
  return Number(
    run(
      db,
      "INSERT INTO products (company_id, name, code, unit, price_cents, stock) VALUES (?, ?, ?, 'un', ?, ?)",
      companyId,
      name,
      `P${seq}`,
      priceCents,
      stock,
    ).lastInsertRowid,
  );
}

/** Pedido histórico gravado direto, com data, status e itens [productId, qtd, preço, nome]. */
function addOrder(db, { companyId, clientId, days, status = "entregue", items = [], total }) {
  const cents = total ?? items.reduce((sum, [, qty, price]) => sum + qty * price, 0);
  const number = Number(one(db, "SELECT COALESCE(MAX(number), 0) + 1 AS n FROM orders WHERE company_id = ?", companyId).n);
  const id = Number(
    run(
      db,
      "INSERT INTO orders (company_id, number, client_id, status, total_cents, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      companyId,
      number,
      clientId,
      status,
      cents,
      daysAgo(days),
      daysAgo(days),
    ).lastInsertRowid,
  );
  for (const [productId, qty, price, name = "Item antigo"] of items) {
    run(
      db,
      "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES (?, ?, ?, 'un', ?, ?)",
      id,
      productId,
      name,
      qty,
      price,
    );
  }
  return id;
}

const names = (rows) => rows.map((row) => row.name);

// ---------------------------------------------------------------------------
// 1. Filtro de inativos
// ---------------------------------------------------------------------------
test("janelas de 30, 45 e 60 dias, com contagem igual à lista", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db);
  for (const days of [10, 29, 30, 44, 45, 59, 60, 200]) {
    addOrder(db, { companyId, clientId: addClient(db, companyId, `D${days}`), days, total: 1000 });
  }
  const list = async (days) => names(await loadInactiveClients(db, { companyId, days, nowMs: NOW }));
  assert.deepEqual(await list(30), ["D200", "D60", "D59", "D45", "D44", "D30"]);
  assert.deepEqual(await list(45), ["D200", "D60", "D59", "D45"]);
  assert.deepEqual(await list(60), ["D200", "D60"]);
  assert.deepEqual(await countInactiveClients(db, { companyId, nowMs: NOW }), { 30: 6, 45: 4, 60: 2 });
});

test("só entra cliente ativo com pedido efetivado e sem compra recente", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db);
  const add = (name, orders, options) => {
    const clientId = addClient(db, companyId, name, options);
    for (const order of orders) addOrder(db, { companyId, clientId, total: 1000, ...order });
  };
  add("Só cancelado", [{ days: 90, status: "cancelado" }]);
  add("Só orçamento", [{ days: 90, status: "orcamento" }]);
  add("Sem pedido", []);
  add("Antigo e recente", [{ days: 90 }, { days: 3, status: "aprovado" }]);
  add("Desativado", [{ days: 90 }], { active: 0 });
  add("Antigo + orçamento recente", [{ days: 90 }, { days: 2, status: "orcamento" }]);
  add("Antigo + cancelado recente", [{ days: 80 }, { days: 2, status: "cancelado" }]);
  for (const status of ["aprovado", "separacao", "enviado"]) add(status, [{ days: 40, status }]);

  assert.deepEqual(names(await loadInactiveClients(db, { companyId, days: 30, nowMs: NOW })), [
    "Antigo + orçamento recente",
    "Antigo + cancelado recente",
    "aprovado",
    "enviado",
    "separacao",
  ]);
});

test("orçamento antigo convertido há pouco conta como compra recente", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Demorou para fechar");
  const product = addProduct(db, companyId, "Parafuso", 1000);
  const orderId = addOrder(db, { companyId, clientId, days: 50, status: "orcamento", items: [[product, 1, 1000]] });
  assert.equal((await convertQuoteToOrderCore(db, { companyId, orderId, userId })).ok, true);
  run(db, "UPDATE pedido_parcelas SET created_at = ? WHERE pedido_id = ?", daysAgo(1), orderId);
  assert.deepEqual(await loadInactiveClients(db, { companyId, days: 30, nowMs: NOW }), []);
});

test("dados do cliente: último pedido, quantidade, ticket médio em centavos e ordenação", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db);
  const ana = addClient(db, companyId, "Ana");
  addOrder(db, { companyId, clientId: ana, days: 100, total: 1000 });
  addOrder(db, { companyId, clientId: ana, days: 90, total: 9999, status: "cancelado" });
  const last = addOrder(db, { companyId, clientId: ana, days: 40, total: 2001 });
  const bia = addClient(db, companyId, "Bia");
  addOrder(db, { companyId, clientId: bia, days: 35, total: 5000 });

  const rows = await loadInactiveClients(db, { companyId, days: 30, nowMs: NOW });
  assert.deepEqual(names(rows), ["Ana", "Bia"]);
  assert.deepEqual(rows[0], {
    id: ana,
    name: "Ana",
    phone: "(65) 99999-0000",
    lastContactedAt: null,
    daysInactive: 40,
    lastOrderId: last,
    lastOrderNumber: 3,
    lastOrderAt: daysAgo(40),
    lastOrderCents: 2001,
    ordersCount: 2,
    avgTicketCents: 1501,
  });
  assert.deepEqual(names(await loadInactiveClients(db, { companyId, days: 30, sort: "valor", nowMs: NOW })), ["Bia", "Ana"]);
});

test("parâmetros da URL: padrão 30 dias, só janelas e ordens conhecidas", () => {
  assert.deepEqual(parseInactiveParams({}), { days: 30, sort: "dias" });
  assert.deepEqual(parseInactiveParams({ dias: "45", ordem: "valor" }), { days: 45, sort: "valor" });
  assert.deepEqual(parseInactiveParams({ dias: "31", ordem: "x; DROP" }), { days: 30, sort: "dias" });
  assert.deepEqual(parseInactiveParams({ dias: ["60"] }), { days: 60, sort: "dias" });
});

// ---------------------------------------------------------------------------
// 2. Contato + wa.me
// ---------------------------------------------------------------------------
test("registra last_contacted_at e o radar mostra há quantos dias", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana");
  addOrder(db, { companyId, clientId, days: 40, total: 1000 });
  assert.deepEqual(await registerClientContact(db, { companyId, clientId, nowMs: NOW - 3 * DAY }), { ok: true });
  const [row] = await loadInactiveClients(db, { companyId, days: 30, nowMs: NOW });
  assert.equal(row.lastContactedAt, daysAgo(3));
  assert.equal(contactedLabel(row.lastContactedAt, NOW), "Contatado há 3d");
  assert.equal(contactedLabel(daysAgo(0), NOW), "Contatado hoje");
  assert.equal(contactedLabel(null, NOW), "");
  assert.deepEqual(await registerClientContact(db, { companyId, clientId: "abc", nowMs: NOW }), { ok: false });
});

test("link wa.me de reativação cita cliente e empresa, sem preço; sem telefone não há link", () => {
  const url = buildReactivationWhatsAppUrl({
    clientName: "Mercado Sol & Cia",
    clientPhone: "(65) 99999-0000",
    companyName: "Loja Lua",
  });
  assert.ok(url.startsWith("https://wa.me/5565999990000?text="));
  const text = new URL(url).searchParams.get("text");
  assert.match(text, /Mercado Sol & Cia/);
  assert.match(text, /Loja Lua/);
  assert.doesNotMatch(text, /R\$|preço|desconto/i);
  assert.equal(buildReactivationWhatsAppUrl({ clientName: "Ana", clientPhone: "", companyName: "Loja" }), "");
  assert.equal(buildReactivationWhatsAppUrl({ clientName: "Ana", clientPhone: "9999", companyName: "Loja" }), "");
});

// ---------------------------------------------------------------------------
// 3. Repetir pedido
// ---------------------------------------------------------------------------
test("repetir recalcula pela tabela do cliente e pela faixa de volume, sem estoque nem parcelas", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana");
  const fixed = addProduct(db, companyId, "Com regra", 2000);
  const volume = addProduct(db, companyId, "Com faixa", 1000);
  const same = addProduct(db, companyId, "Sem mudança", 500);
  await saveClientPriceRule(db, companyId, { clientId, productId: fixed, mode: "fixed", fixedPriceCents: 1800 });
  run(db, "INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents) VALUES (?, ?, 10, 700)", companyId, volume);
  const source = addOrder(db, {
    companyId,
    clientId,
    days: 40,
    items: [[fixed, 2, 1500], [volume, 12, 900], [same, 1, 500]],
  });
  run(
    db,
    "UPDATE orders SET frete_cents = 300, servicos_cents = 200, payment_terms = '30_60', vendedor_nome = 'Rui', total_cents = total_cents + 500 WHERE id = ?",
    source,
  );
  const before = { stock: count(db, "stock_movements"), parcels: count(db, "pedido_parcelas"), source: { ...one(db, "SELECT * FROM orders WHERE id = ?", source) } };

  const result = await repeatOrderCore(db, { companyId, userId, orderId: source });
  assert.equal(result.ok, true, result.error);
  const created = one(db, "SELECT * FROM orders WHERE id = ?", result.id);
  assert.equal(created.status, "orcamento");
  assert.equal(created.repeated_from_order_id, source);
  assert.equal(created.client_id, clientId);
  assert.equal(created.payment_terms, "30_60");
  assert.equal(created.vendedor_nome, "Rui");
  assert.equal(created.total_cents, 2 * 1800 + 12 * 700 + 500 + 500);

  const items = db.sqlite
    .prepare("SELECT product_id, quantity, unit_price_cents, price_source FROM order_items WHERE order_id = ? ORDER BY id")
    .all(result.id)
    .map((row) => ({ ...row }));
  assert.deepEqual(items, [
    { product_id: fixed, quantity: 2, unit_price_cents: 1800, price_source: "rule_fixed" },
    { product_id: volume, quantity: 12, unit_price_cents: 700, price_source: "volume" },
    { product_id: same, quantity: 1, unit_price_cents: 500, price_source: "catalog" },
  ]);
  assert.deepEqual(parseRepeatNotice(created.repeat_notice), {
    changed: [
      { name: "Com regra", fromCents: 1500, toCents: 1800 },
      { name: "Com faixa", fromCents: 900, toCents: 700 },
    ],
    skipped: [],
    extrasCents: 500,
  });

  assert.equal(count(db, "stock_movements"), before.stock);
  assert.equal(count(db, "pedido_parcelas"), before.parcels);
  assert.equal(one(db, "SELECT stock FROM products WHERE id = ?", fixed).stock, 100);
  assert.deepEqual({ ...one(db, "SELECT * FROM orders WHERE id = ?", source) }, before.source, "o original não muda");
});

test("preço editado à mão no original não é copiado", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana");
  const productId = addProduct(db, companyId, "Parafuso", 1000);
  const original = await createOrderCore(db, {
    companyId,
    userId,
    clientId,
    canOverridePrice: true,
    items: [{ productId, quantity: 1, override: { mode: "price", priceCents: 100 } }],
  });
  const result = await repeatOrderCore(db, { companyId, userId, orderId: original.id });
  assert.equal(one(db, "SELECT total_cents FROM orders WHERE id = ?", result.id).total_cents, 1000);
});

test("radar repete o último pedido válido, ignorando orçamento e cancelado mais novos", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana");
  const productId = addProduct(db, companyId, "Parafuso", 1000);
  addOrder(db, { companyId, clientId, days: 90, items: [[productId, 1, 1000]] });
  const valid = addOrder(db, { companyId, clientId, days: 40, items: [[productId, 7, 1000]] });
  addOrder(db, { companyId, clientId, days: 2, status: "orcamento", items: [[productId, 3, 1000]] });
  addOrder(db, { companyId, clientId, days: 1, status: "cancelado", items: [[productId, 4, 1000]] });
  assert.equal((await loadLastValidOrder(db, { companyId, clientId, nowMs: NOW })).lastOrderId, valid);
  const result = await repeatLastOrderCore(db, { companyId, userId, clientId });
  assert.equal(one(db, "SELECT repeated_from_order_id AS id FROM orders WHERE id = ?", result.id).id, valid);

  const newcomer = addClient(db, companyId, "Novo");
  assert.equal(await loadLastValidOrder(db, { companyId, clientId: newcomer }), null);
  assert.equal((await repeatLastOrderCore(db, { companyId, userId, clientId: newcomer })).reason, "no_order");
});

// ---------------------------------------------------------------------------
// 4. Itens indisponíveis
// ---------------------------------------------------------------------------
test("item inativo ou excluído é pulado com aviso; os demais seguem", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana");
  const ok = addProduct(db, companyId, "Vende", 1000);
  const off = addProduct(db, companyId, "Saiu de linha", 1000);
  run(db, "UPDATE products SET active = 0 WHERE id = ?", off);
  const source = addOrder(db, {
    companyId,
    clientId,
    days: 40,
    items: [[off, 1, 1000, "Saiu de linha"], [null, 5, 300, "Excluído"], [ok, 2, 1000, "Vende"]],
  });
  const result = await repeatOrderCore(db, { companyId, userId, orderId: source });
  assert.equal(result.ok, true, result.error);
  const created = one(db, "SELECT total_cents, repeat_notice FROM orders WHERE id = ?", result.id);
  assert.equal(created.total_cents, 2000);
  assert.deepEqual(parseRepeatNotice(created.repeat_notice), {
    changed: [],
    skipped: [{ name: "Saiu de linha" }, { name: "Excluído" }],
    extrasCents: 0,
  });
});

test("com todos os itens indisponíveis nenhum rascunho é criado", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana");
  const off = addProduct(db, companyId, "Saiu de linha", 1000);
  run(db, "UPDATE products SET active = 0 WHERE id = ?", off);
  const source = addOrder(db, { companyId, clientId, days: 40, items: [[off, 1, 1000], [null, 1, 1000]] });
  const orders = count(db, "orders");
  const result = await repeatOrderCore(db, { companyId, userId, orderId: source });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "unavailable");
  assert.match(result.error, /nenhum item/i);
  assert.equal(count(db, "orders"), orders);
});

test("cliente desativado bloqueia a repetição com motivo claro", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana", { active: 0 });
  const productId = addProduct(db, companyId, "Parafuso", 1000);
  const source = addOrder(db, { companyId, clientId, days: 40, items: [[productId, 1, 1000]] });
  assert.equal((await repeatOrderCore(db, { companyId, userId, orderId: source })).reason, "client_inactive");
});

test("aviso ausente ou corrompido não quebra a tela", () => {
  assert.equal(parseRepeatNotice(null), null);
  assert.equal(parseRepeatNotice("{oops"), null);
  assert.deepEqual(parseRepeatNotice('{"changed":"x"}'), { changed: [], skipped: [], extrasCents: 0 });
});

// ---------------------------------------------------------------------------
// 5. Isolamento entre empresas
// ---------------------------------------------------------------------------
test("radar, contato e repetição nunca cruzam company_id", async () => {
  const db = await freshDb();
  const a = seedCompany(db, "A");
  const b = seedCompany(db, "B");
  const clientId = addClient(db, a.companyId, "Cliente da A");
  const productId = addProduct(db, a.companyId, "Produto da A", 1000);
  const orderId = addOrder(db, { companyId: a.companyId, clientId, days: 40, items: [[productId, 1, 1000]] });
  const orders = count(db, "orders");
  const { companyId, userId } = b;

  assert.deepEqual(await loadInactiveClients(db, { companyId, days: 30, nowMs: NOW }), []);
  assert.deepEqual(await countInactiveClients(db, { companyId, nowMs: NOW }), { 30: 0, 45: 0, 60: 0 });
  assert.equal(await loadLastValidOrder(db, { companyId, clientId }), null);
  assert.deepEqual(await registerClientContact(db, { companyId, clientId }), { ok: false });
  assert.equal(one(db, "SELECT last_contacted_at AS at FROM clients WHERE id = ?", clientId).at, null);
  assert.equal((await repeatOrderCore(db, { companyId, userId, orderId })).reason, "not_found");
  assert.equal((await repeatLastOrderCore(db, { companyId, userId, clientId })).reason, "no_order");
  assert.equal(count(db, "orders"), orders);

  // Item que aponta para produto de outra empresa conta como indisponível.
  const own = addClient(db, companyId, "Cliente da B");
  const crossed = addOrder(db, { companyId, clientId: own, days: 40, items: [[productId, 1, 1000]] });
  assert.equal((await repeatOrderCore(db, { companyId, userId, orderId: crossed })).reason, "unavailable");
});

// ---------------------------------------------------------------------------
// 6. Migração v14 → v15
// ---------------------------------------------------------------------------
test("SCHEMA_VERSION inclui a v15", () => {
  assert.ok(SCHEMA_VERSION >= 15);
});

test("migração v14 → v15 preserva os dados e é idempotente", async () => {
  const db = await freshDb();
  const { companyId, userId } = seedCompany(db);
  const clientId = addClient(db, companyId, "Ana");
  const productId = addProduct(db, companyId, "Parafuso", 1000);
  const orderId = addOrder(db, { companyId, clientId, days: 40, items: [[productId, 2, 1000]] });
  // Volta o banco ao formato da v14.
  run(db, "DROP INDEX idx_orders_company_client");
  run(db, "ALTER TABLE clients DROP COLUMN last_contacted_at");
  run(db, "ALTER TABLE orders DROP COLUMN repeated_from_order_id");
  run(db, "ALTER TABLE orders DROP COLUMN repeat_notice");
  run(db, "UPDATE app_meta SET value = '14' WHERE key = 'schema_version'");
  const client = { ...one(db, "SELECT * FROM clients WHERE id = ?", clientId) };
  const order = { ...one(db, "SELECT * FROM orders WHERE id = ?", orderId) };

  await ensureSchema(db, {});
  run(db, "UPDATE app_meta SET value = '14' WHERE key = 'schema_version'");
  await ensureSchema(db, {});

  assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
  assert.deepEqual({ ...one(db, "SELECT * FROM clients WHERE id = ?", clientId) }, { ...client, last_contacted_at: null });
  assert.deepEqual(
    { ...one(db, "SELECT * FROM orders WHERE id = ?", orderId) },
    { ...order, repeated_from_order_id: null, repeat_notice: null },
  );
  assert.equal(count(db, "order_items"), 1);
  assert.equal((await repeatOrderCore(db, { companyId, userId, orderId })).ok, true);
});

// ---------------------------------------------------------------------------
// Rota de contato
// ---------------------------------------------------------------------------
test("rota de contato usa runtime nodejs e a empresa da sessão", () => {
  const route = readFileSync(new URL("../app/api/clientes/[id]/contato/route.js", import.meta.url), "utf8");
  assert.match(route, /export const runtime = "nodejs"/);
  assert.match(route, /companyId: company\.id/);
});
