// Tabela de preço por cliente (v1.12.0): precedência fixo/desconto do produto →
// desconto padrão do cliente → catálogo, edição pontual no pedido, isolamento
// multi-empresa e migração v6 só com sqlite_master. SQLite real (node:sqlite) no formato do D1.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import { createOrderCore, updateOrderCore } from "../lib/order-workflow.js";
import {
  applyDiscount,
  deleteClientPriceRule,
  listClientPriceRules,
  loadClientPricing,
  normalizePct,
  parseMoneyToCents,
  PRICE_SOURCES,
  priceSourceLabel,
  resolveUnitPrice,
  saveClientPriceRule,
} from "../lib/pricing.js";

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
        const out = statements.map((s) => s.runSync());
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
const rows = (db, sql, ...params) => db.sqlite.prepare(sql).all(...params);

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

/** Empresa com cliente e três produtos: A R$ 100,00 · B R$ 50,00 · C R$ 10,00. */
function seedCompany(db, { email = "dono@b2b.com.br", discount = 0 } = {}) {
  const userId = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", email).lastInsertRowid);
  const companyId = Number(run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Distribuidora')", userId).lastInsertRowid);
  const clientId = Number(
    run(db, "INSERT INTO clients (company_id, name, default_discount_pct) VALUES (?, 'Mercado Atacado', ?)", companyId, discount)
      .lastInsertRowid,
  );
  const product = (name, code, price) =>
    Number(
      run(db, "INSERT INTO products (company_id, name, code, price_cents, stock) VALUES (?, ?, ?, ?, 100)", companyId, name, code, price)
        .lastInsertRowid,
    );
  return {
    userId,
    companyId,
    clientId,
    a: product("Produto A", "A", 10000),
    b: product("Produto B", "B", 5000),
    c: product("Produto C", "C", 1000),
  };
}

function itemsOf(db, orderId) {
  return rows(
    db,
    "SELECT product_id, unit_price_cents, price_source, list_price_cents, discount_pct FROM order_items WHERE order_id = ? ORDER BY product_id",
    orderId,
  );
}

// ---------------------------------------------------------------------------
// Regra pura
// ---------------------------------------------------------------------------
test("precedência: preço fixo do produto vence desconto padrão e catálogo", () => {
  const r = resolveUnitPrice({
    basePriceCents: 10000,
    rule: { pricing_mode: "fixed", fixed_price_cents: 8250 },
    clientDefaultDiscountPct: 20,
  });
  assert.equal(r.priceCents, 8250);
  assert.equal(r.source, PRICE_SOURCES.RULE_FIXED);
  assert.equal(r.discountPct, 17.5);
  assert.equal(priceSourceLabel(r.source), "Preço fixo");
});

test("precedência: desconto do produto vence o desconto padrão do cliente", () => {
  const r = resolveUnitPrice({
    basePriceCents: 10000,
    rule: { pricing_mode: "discount_pct", discount_pct: 5 },
    clientDefaultDiscountPct: 20,
  });
  assert.equal(r.priceCents, 9500);
  assert.equal(r.source, PRICE_SOURCES.RULE_DISCOUNT);
  assert.equal(priceSourceLabel(r.source), "Desc. cliente");
});

test("precedência: sem regra do produto usa desconto padrão; sem nada usa catálogo", () => {
  const withDefault = resolveUnitPrice({ basePriceCents: 5000, clientDefaultDiscountPct: 10 });
  assert.equal(withDefault.priceCents, 4500);
  assert.equal(withDefault.source, PRICE_SOURCES.CLIENT_DEFAULT);

  const catalog = resolveUnitPrice({ basePriceCents: 5000 });
  assert.equal(catalog.priceCents, 5000);
  assert.equal(catalog.source, PRICE_SOURCES.CATALOG);
  assert.equal(priceSourceLabel(catalog.source), "Catálogo");
});

test("precedência: edição pontual vence tudo e regra inválida é ignorada", () => {
  const manual = resolveUnitPrice({
    basePriceCents: 10000,
    rule: { pricing_mode: "fixed", fixed_price_cents: 8000 },
    clientDefaultDiscountPct: 10,
    override: { mode: "price", priceCents: 7777 },
  });
  assert.equal(manual.priceCents, 7777);
  assert.equal(manual.source, PRICE_SOURCES.MANUAL);
  assert.equal(priceSourceLabel(manual.source), "Editado no pedido");

  const manualPct = resolveUnitPrice({ basePriceCents: 10000, override: { mode: "discount_pct", pct: 12.5 } });
  assert.equal(manualPct.priceCents, 8750);

  // Regra corrompida (modo desconhecido, % fora da faixa) cai para o próximo nível.
  const broken = resolveUnitPrice({
    basePriceCents: 10000,
    rule: { pricing_mode: "discount_pct", discount_pct: 150 },
    clientDefaultDiscountPct: 10,
  });
  assert.equal(broken.source, PRICE_SOURCES.CLIENT_DEFAULT);
  assert.equal(broken.priceCents, 9000);

  // Override inválido não vira preço zero.
  const badOverride = resolveUnitPrice({ basePriceCents: 10000, override: { mode: "price", priceCents: -1 } });
  assert.equal(badOverride.source, PRICE_SOURCES.CATALOG);
});

test("helpers de dinheiro e percentual: centavos inteiros, vírgula brasileira", () => {
  assert.equal(parseMoneyToCents("1.234,56"), 123456);
  assert.equal(parseMoneyToCents("R$ 10"), 1000);
  assert.equal(parseMoneyToCents("0,10"), 10);
  assert.equal(parseMoneyToCents(""), null);
  assert.equal(parseMoneyToCents("-5"), null);
  assert.equal(normalizePct("7,5"), 7.5);
  assert.equal(normalizePct("101"), null);
  assert.equal(applyDiscount(999, 33.33), 666);
});

// ---------------------------------------------------------------------------
// Migração v6
// ---------------------------------------------------------------------------
test("migração v6: colunas, tabela e índice único criados só via sqlite_master", async () => {
  const db = await freshDb();
  assert.equal(SCHEMA_VERSION, 12);
  assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
  const sqlOf = (name) => String(one(db, "SELECT sql FROM sqlite_master WHERE name = ?", name)?.sql ?? "");
  for (const col of ["default_discount_pct", "inscricao_estadual", "ponto_referencia"]) {
    assert.match(sqlOf("clients"), new RegExp(col));
  }
  for (const col of ["sku", "marca", "ncm", "unit"]) assert.match(sqlOf("products"), new RegExp(`\\b${col}\\b`));
  for (const col of ["price_source", "list_price_cents", "discount_pct"]) assert.match(sqlOf("order_items"), new RegExp(col));
  assert.match(sqlOf("cliente_produto_precos"), /CHECK \(pricing_mode IN \('fixed', 'discount_pct'\)\)/);
  assert.match(sqlOf("idx_cpp_company_client_product"), /UNIQUE INDEX/);

  const src = fs.readFileSync(new URL("../lib/db.js", import.meta.url), "utf8");
  assert.equal(/PRAGMA\s/i.test(src) || /pragma_table_info/i.test(src), false);
});

test("migração v6: banco na v5 sobe só o passo incremental e preserva dados", async () => {
  const db = await freshDb();
  const seed = seedCompany(db);
  // Simula um banco v5: tira a tabela nova e volta a versão.
  run(db, "DROP TABLE cliente_produto_precos");
  run(db, "UPDATE app_meta SET value = '5' WHERE key = 'schema_version'");

  await ensureSchema(db, {});
  assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM products WHERE company_id = ?", seed.companyId).n, 3);
  assert.ok(one(db, "SELECT name FROM sqlite_master WHERE name = 'cliente_produto_precos'"));
  // Idempotente: rodar de novo não quebra.
  run(db, "UPDATE app_meta SET value = '5' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
});

test("índice único: uma regra por (empresa, cliente, produto) — salvar de novo atualiza", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  assert.equal(
    (await saveClientPriceRule(db, s.companyId, { clientId: s.clientId, productId: s.a, mode: "fixed", fixedPriceCents: 9000 })).ok,
    true,
  );
  assert.equal(
    (await saveClientPriceRule(db, s.companyId, { clientId: s.clientId, productId: s.a, mode: "discount_pct", discountPct: 15 })).ok,
    true,
  );
  const list = await listClientPriceRules(db, s.companyId, s.clientId);
  assert.equal(list.length, 1);
  assert.equal(list[0].pricing_mode, "discount_pct");
  assert.equal(list[0].discount_pct, 15);
  assert.equal(list[0].fixed_price_cents, null);

  assert.throws(() =>
    run(
      db,
      "INSERT INTO cliente_produto_precos (company_id, cliente_id, produto_id, pricing_mode) VALUES (?, ?, ?, 'fixed')",
      s.companyId,
      s.clientId,
      s.a,
    ),
  );
  assert.throws(() =>
    run(
      db,
      "INSERT INTO cliente_produto_precos (company_id, cliente_id, produto_id, pricing_mode) VALUES (?, ?, ?, 'outro')",
      s.companyId,
      s.clientId,
      s.b,
    ),
  );

  const invalid = await saveClientPriceRule(db, s.companyId, {
    clientId: s.clientId,
    productId: s.b,
    mode: "discount_pct",
    discountPct: 0,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, "desconto");
});

// ---------------------------------------------------------------------------
// Pedido: preço resolvido no servidor
// ---------------------------------------------------------------------------
test("pedido: aplica fixo, desconto do produto, desconto padrão e catálogo em uma vez", async () => {
  const db = await freshDb();
  const s = seedCompany(db, { discount: 10 });
  await saveClientPriceRule(db, s.companyId, { clientId: s.clientId, productId: s.a, mode: "fixed", fixedPriceCents: 8000 });
  await saveClientPriceRule(db, s.companyId, { clientId: s.clientId, productId: s.b, mode: "discount_pct", discountPct: 20 });

  const created = await createOrderCore(db, {
    companyId: s.companyId,
    userId: s.userId,
    clientId: s.clientId,
    items: [
      { productId: s.a, quantity: 2 },
      { productId: s.b, quantity: 1 },
      { productId: s.c, quantity: 3 },
    ],
  });
  assert.equal(created.ok, true, created.error);

  const items = itemsOf(db, created.id);
  assert.deepEqual(
    items.map((i) => [i.unit_price_cents, i.price_source, i.list_price_cents]),
    [
      [8000, "rule_fixed", 10000],
      [4000, "rule_discount", 5000],
      [900, "client_default", 1000],
    ],
  );
  // 2×80 + 1×40 + 3×9 = 227,00
  assert.equal(one(db, "SELECT total_cents FROM orders WHERE id = ?", created.id).total_cents, 22700);
  // Catálogo intacto.
  assert.equal(one(db, "SELECT price_cents FROM products WHERE id = ?", s.a).price_cents, 10000);
});

test("pedido: cliente sem tabela fica no catálogo", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const created = await createOrderCore(db, {
    companyId: s.companyId,
    userId: s.userId,
    clientId: s.clientId,
    items: [{ productId: s.a, quantity: 1 }],
  });
  assert.deepEqual(
    itemsOf(db, created.id).map((i) => [i.unit_price_cents, i.price_source]),
    [[10000, "catalog"]],
  );
});

test("edição pontual: só com permissão, não altera catálogo nem regra salva", async () => {
  const db = await freshDb();
  const s = seedCompany(db, { discount: 10 });
  await saveClientPriceRule(db, s.companyId, { clientId: s.clientId, productId: s.a, mode: "fixed", fixedPriceCents: 8000 });

  const items = [
    { productId: s.a, quantity: 1, override: { mode: "price", priceCents: 7000 } },
    { productId: s.b, quantity: 1, override: { mode: "discount_pct", pct: 30 } },
  ];

  // Sem permissão (vendedor): o preço enviado pela tela é ignorado.
  const seller = await createOrderCore(db, { companyId: s.companyId, userId: s.userId, clientId: s.clientId, items });
  assert.deepEqual(
    itemsOf(db, seller.id).map((i) => [i.unit_price_cents, i.price_source]),
    [
      [8000, "rule_fixed"],
      [4500, "client_default"],
    ],
  );

  // Com permissão (dono): vale o editado, marcado como "manual".
  const owner = await createOrderCore(db, {
    companyId: s.companyId,
    userId: s.userId,
    clientId: s.clientId,
    items,
    canOverridePrice: true,
  });
  assert.deepEqual(
    itemsOf(db, owner.id).map((i) => [i.unit_price_cents, i.price_source, i.discount_pct]),
    [
      [7000, "manual", 30],
      [3500, "manual", 30],
    ],
  );

  assert.equal(one(db, "SELECT price_cents FROM products WHERE id = ?", s.a).price_cents, 10000);
  const rule = one(db, "SELECT pricing_mode, fixed_price_cents FROM cliente_produto_precos WHERE produto_id = ?", s.a);
  assert.deepEqual({ ...rule }, { pricing_mode: "fixed", fixed_price_cents: 8000 });
  assert.equal(one(db, "SELECT default_discount_pct FROM clients WHERE id = ?", s.clientId).default_discount_pct, 10);
});

test("edição do pedido: vendedor mexe na quantidade sem perder o preço editado pelo dono", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const created = await createOrderCore(db, {
    companyId: s.companyId,
    userId: s.userId,
    clientId: s.clientId,
    items: [
      { productId: s.a, quantity: 1, override: { mode: "price", priceCents: 6000 } },
      { productId: s.c, quantity: 1 },
    ],
    canOverridePrice: true,
  });

  const updated = await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: created.id,
    clientId: s.clientId,
    items: [
      { productId: s.a, quantity: 3, override: { mode: "price", priceCents: 1 } },
      { productId: s.c, quantity: 2 },
    ],
  });
  assert.equal(updated.ok, true, updated.error);
  assert.deepEqual(
    itemsOf(db, created.id).map((i) => [i.unit_price_cents, i.price_source]),
    [
      [6000, "manual"],
      [1000, "catalog"],
    ],
  );
  assert.equal(one(db, "SELECT total_cents FROM orders WHERE id = ?", created.id).total_cents, 20000);

  // Dono volta a linha para o automático (sem override) → regra do cliente/catálogo.
  await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: created.id,
    clientId: s.clientId,
    items: [{ productId: s.a, quantity: 1 }],
    canOverridePrice: true,
  });
  assert.deepEqual(itemsOf(db, created.id).map((i) => [i.unit_price_cents, i.price_source]), [[10000, "catalog"]]);
});

test("multi-empresa: regra e cliente de outra empresa nunca vazam", async () => {
  const db = await freshDb();
  const s1 = seedCompany(db, { email: "um@b2b.com.br" });
  const s2 = seedCompany(db, { email: "dois@b2b.com.br", discount: 50 });

  // Empresa 1 não grava regra em cliente/produto da empresa 2.
  const cross = await saveClientPriceRule(db, s1.companyId, {
    clientId: s2.clientId,
    productId: s2.a,
    mode: "fixed",
    fixedPriceCents: 1,
  });
  assert.equal(cross.ok, false);
  const crossProduct = await saveClientPriceRule(db, s1.companyId, {
    clientId: s1.clientId,
    productId: s2.a,
    mode: "fixed",
    fixedPriceCents: 1,
  });
  assert.equal(crossProduct.ok, false);

  // Tabela do cliente da empresa 2 não é lida pela empresa 1.
  assert.equal(await loadClientPricing(db, s1.companyId, s2.clientId), null);

  // Regra gravada direto no banco com company_id errado é ignorada.
  run(
    db,
    "INSERT INTO cliente_produto_precos (company_id, cliente_id, produto_id, pricing_mode, fixed_price_cents) VALUES (?, ?, ?, 'fixed', 1)",
    s2.companyId,
    s1.clientId,
    s1.a,
  );
  const pricing = await loadClientPricing(db, s1.companyId, s1.clientId);
  assert.deepEqual(pricing.rules, {});

  const created = await createOrderCore(db, {
    companyId: s1.companyId,
    userId: s1.userId,
    clientId: s1.clientId,
    items: [{ productId: s1.a, quantity: 1 }],
  });
  assert.equal(itemsOf(db, created.id)[0].unit_price_cents, 10000);

  // Remover na empresa 1 não apaga regra da empresa 2.
  await saveClientPriceRule(db, s2.companyId, { clientId: s2.clientId, productId: s2.a, mode: "fixed", fixedPriceCents: 5 });
  await deleteClientPriceRule(db, s1.companyId, { clientId: s2.clientId, productId: s2.a });
  assert.equal((await listClientPriceRules(db, s2.companyId, s2.clientId)).length, 1);
});

test("governança: zero dangerouslySetInnerHTML e zero pragma nos arquivos novos", () => {
  for (const file of [
    "../lib/pricing.js",
    "../app/(app)/clientes/[id]/page.js",
    "../app/(app)/clientes/[id]/price-rule-form.js",
    "../app/(app)/pedidos/novo/new-order-form.js",
  ]) {
    const src = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(src.includes("dangerouslySetInnerHTML"), false, file);
    assert.equal(/PRAGMA\s/i.test(src), false, file);
  }
});
