// Atacado por quantidade e embalagem (v1.13.0): faixas de volume concorrendo com a
// tabela do cliente (vence só a mais vantajosa), múltiplo de caixa / pedido mínimo
// sem bloqueio, migração v7 e isolamento multi-empresa. SQLite real (node:sqlite).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import { createOrderCore, loadCompanyProducts, updateOrderCore } from "../lib/order-workflow.js";
import {
  checkPackQuantity,
  loadProductTiers,
  nextTierHint,
  normalizePackNumber,
  parseTierRows,
  PRICE_SOURCES,
  priceSourceLabel,
  replaceTierStatements,
  resolveUnitPrice,
  saveClientPriceRule,
  stepQuantity,
  suggestedQuantity,
  tierForQuantity,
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

// Parafuso: catálogo R$ 2,00; caixa com 12; faixas 12 → R$ 1,80 e 48 → R$ 1,65.
const TIERS = [
  { min_qty: 48, unit_price_cents: 165 },
  { min_qty: 12, unit_price_cents: 180 },
];

async function seedCompany(db, { email = "dono@atacado.com.br", discount = 0, pack = 12, minQty = 1 } = {}) {
  const userId = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", email).lastInsertRowid);
  const companyId = Number(run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Atacadista')", userId).lastInsertRowid);
  const clientId = Number(
    run(db, "INSERT INTO clients (company_id, name, default_discount_pct) VALUES (?, 'Obra Norte', ?)", companyId, discount)
      .lastInsertRowid,
  );
  const productId = Number(
    run(
      db,
      "INSERT INTO products (company_id, name, code, unit, price_cents, stock, min_qty, pack_multiple) VALUES (?, 'Parafuso', 'PF', 'un', 200, 1000, ?, ?)",
      companyId,
      minQty,
      pack,
    ).lastInsertRowid,
  );
  await db.batch(replaceTierStatements(db, companyId, "SELECT ?", [productId], TIERS));
  return { userId, companyId, clientId, productId };
}

async function orderLine(db, s, quantity, extra = {}) {
  const created = await createOrderCore(db, {
    companyId: s.companyId,
    userId: s.userId,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity, ...extra }],
    ...("canOverridePrice" in extra ? { canOverridePrice: extra.canOverridePrice } : {}),
  });
  assert.equal(created.ok, true, created.error);
  return {
    id: created.id,
    ...one(db, "SELECT unit_price_cents, price_source, list_price_cents, discount_pct FROM order_items WHERE order_id = ?", created.id),
    total: one(db, "SELECT total_cents FROM orders WHERE id = ?", created.id).total_cents,
  };
}

// ---------------------------------------------------------------------------
// Faixas
// ---------------------------------------------------------------------------
test("faixas: degrau alcançado pela quantidade e próximo degrau", () => {
  assert.equal(tierForQuantity(TIERS, 11), null);
  assert.equal(tierForQuantity(TIERS, 12).unit_price_cents, 180);
  assert.equal(tierForQuantity(TIERS, 47).unit_price_cents, 180);
  assert.equal(tierForQuantity(TIERS, 48).unit_price_cents, 165);
  assert.equal(tierForQuantity(TIERS, 500).unit_price_cents, 165);
  // Faixa maior mais cara (cadastro estranho) nunca piora o preço.
  assert.equal(tierForQuantity([...TIERS, { min_qty: 100, unit_price_cents: 190 }], 120).unit_price_cents, 165);

  assert.deepEqual(nextTierHint(TIERS, 10, 200), { addQty: 2, minQty: 12, priceCents: 180 });
  assert.deepEqual(nextTierHint(TIERS, 24, 180), { addQty: 24, minQty: 48, priceCents: 165 });
  assert.equal(nextTierHint(TIERS, 48, 165), null);
  // Degrau que não baixa o preço atual (cliente já paga menos) não vira dica.
  assert.deepEqual(nextTierHint(TIERS, 10, 170), { addQty: 38, minQty: 48, priceCents: 165 });
  assert.equal(nextTierHint(TIERS, 10, 150), null);
});

test("precedência: faixa vence catálogo e desconto padrão quando é mais barata", () => {
  const catalog = resolveUnitPrice({ basePriceCents: 200, tiers: TIERS, quantity: 12 });
  assert.equal(catalog.priceCents, 180);
  assert.equal(catalog.source, PRICE_SOURCES.VOLUME);
  assert.equal(priceSourceLabel(catalog.source), "Atacado");
  assert.equal(catalog.beatenSource, PRICE_SOURCES.CATALOG);
  assert.equal(catalog.beatenPriceCents, 200);

  // Desconto padrão de 5% → R$ 1,90; faixa 12 (R$ 1,80) é melhor.
  const client = resolveUnitPrice({ basePriceCents: 200, clientDefaultDiscountPct: 5, tiers: TIERS, quantity: 12 });
  assert.equal(client.priceCents, 180);
  assert.equal(client.beatenSource, PRICE_SOURCES.CLIENT_DEFAULT);

  // Abaixo da 1ª faixa, nada muda.
  const small = resolveUnitPrice({ basePriceCents: 200, clientDefaultDiscountPct: 5, tiers: TIERS, quantity: 11 });
  assert.equal(small.source, PRICE_SOURCES.CLIENT_DEFAULT);
  assert.equal(small.priceCents, 190);
});

test("precedência: regra do cliente fica quando é melhor; faixa vence só se for mais vantajosa", () => {
  const rule = { pricing_mode: "fixed", fixed_price_cents: 170 };
  const keepsRule = resolveUnitPrice({ basePriceCents: 200, rule, tiers: TIERS, quantity: 12 });
  assert.equal(keepsRule.source, PRICE_SOURCES.RULE_FIXED);
  assert.equal(keepsRule.priceCents, 170);

  const volumeWins = resolveUnitPrice({ basePriceCents: 200, rule, tiers: TIERS, quantity: 48 });
  assert.equal(volumeWins.source, PRICE_SOURCES.VOLUME);
  assert.equal(volumeWins.priceCents, 165);
  assert.equal(volumeWins.beatenSource, PRICE_SOURCES.RULE_FIXED);
  assert.equal(volumeWins.beatenPriceCents, 170);

  // Empate: a regra do cliente continua (faixa só entra se for estritamente menor).
  const tie = resolveUnitPrice({ basePriceCents: 200, rule: { pricing_mode: "fixed", fixed_price_cents: 165 }, tiers: TIERS, quantity: 48 });
  assert.equal(tie.source, PRICE_SOURCES.RULE_FIXED);

  // Edição pontual continua acima de tudo, mesmo mais cara que a faixa.
  const manual = resolveUnitPrice({
    basePriceCents: 200,
    tiers: TIERS,
    quantity: 48,
    override: { mode: "price", priceCents: 199 },
  });
  assert.equal(manual.source, PRICE_SOURCES.MANUAL);
  assert.equal(manual.priceCents, 199);
});

// ---------------------------------------------------------------------------
// Embalagem e pedido mínimo (sugestão, sem bloqueio)
// ---------------------------------------------------------------------------
test("múltiplo da embalagem: sugere o múltiplo superior sem bloquear", () => {
  assert.deepEqual(checkPackQuantity(13, { packMultiple: 12 }), {
    ok: false,
    belowMin: false,
    offPack: true,
    suggestedQty: 24,
    minQty: 1,
    packMultiple: 12,
  });
  assert.equal(checkPackQuantity(24, { packMultiple: 12 }).ok, true);
  assert.equal(checkPackQuantity(5, { packMultiple: 1 }).ok, true);
  assert.equal(suggestedQuantity(1, { packMultiple: 12 }), 12);
});

test("pedido mínimo: alerta abaixo do mínimo e sugere mínimo já arredondado para a caixa", () => {
  const below = checkPackQuantity(3, { minQty: 10 });
  assert.equal(below.belowMin, true);
  assert.equal(below.suggestedQty, 10);
  assert.equal(checkPackQuantity(10, { minQty: 10 }).ok, true);
  // Mínimo 30 com caixa de 12 → 36.
  assert.equal(checkPackQuantity(5, { minQty: 30, packMultiple: 12 }).suggestedQty, 36);
});

test("botões −/+ andam de caixa em caixa e não descem abaixo do mínimo", () => {
  const pack = { packMultiple: 12 };
  assert.equal(stepQuantity(12, 1, pack), 24);
  assert.equal(stepQuantity(13, 1, pack), 24);
  assert.equal(stepQuantity(13, -1, pack), 12);
  assert.equal(stepQuantity(24, -1, pack), 12);
  assert.equal(stepQuantity(12, -1, pack), 12);
  assert.equal(stepQuantity(5, -1, { minQty: 3 }), 4);
  assert.equal(stepQuantity(3, -1, { minQty: 3 }), 3);
  assert.equal(stepQuantity(1, -1, {}), 1);
  assert.equal(normalizePackNumber(""), 1);
  assert.equal(normalizePackNumber("0"), 1);
  assert.equal(normalizePackNumber("12"), 12);
});

test("formulário de faixas: ignora linhas vazias, ordena e recusa dados ruins", () => {
  assert.deepEqual(parseTierRows(["48", "", "12"], ["1,65", "", "1,80"]), {
    ok: true,
    tiers: [
      { min_qty: 12, unit_price_cents: 180 },
      { min_qty: 48, unit_price_cents: 165 },
    ],
  });
  assert.equal(parseTierRows(["1"], ["1,00"]).code, "faixa-qtd");
  assert.equal(parseTierRows(["12"], [""]).code, "faixa-preco");
  assert.equal(parseTierRows(["12", "12"], ["1", "2"]).code, "faixa-repetida");
  assert.equal(parseTierRows(Array.from({ length: 11 }, (_, i) => String(i + 2)), Array(11).fill("1")).code, "faixa-limite");
});

// ---------------------------------------------------------------------------
// Banco e pedido
// ---------------------------------------------------------------------------
test("migração v7: colunas de embalagem, tabela de faixas e índice único", async () => {
  const db = await freshDb();
  assert.equal(SCHEMA_VERSION, 12);
  const products = String(one(db, "SELECT sql FROM sqlite_master WHERE name = 'products'").sql);
  assert.match(products, /\bmin_qty INTEGER NOT NULL DEFAULT 1/);
  assert.match(products, /\bpack_multiple INTEGER NOT NULL DEFAULT 1/);
  assert.match(String(one(db, "SELECT sql FROM sqlite_master WHERE name = 'idx_pfp_company_product_qty'").sql), /UNIQUE/);

  const s = await seedCompany(db);
  assert.throws(() =>
    run(db, "INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents) VALUES (?, ?, 12, 1)", s.companyId, s.productId),
  );
  assert.throws(() =>
    run(db, "INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents) VALUES (?, ?, 1, 1)", s.companyId, s.productId),
  );

  // Banco v6 sobe a v7 e a v8, sem perder dados, e de forma idempotente.
  run(db, "UPDATE app_meta SET value = '6' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  await ensureSchema(db, {});
  assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM produto_faixas_preco").n, 2);
});

test("trocar faixas: substitui todas as faixas do produto de uma vez", async () => {
  const db = await freshDb();
  const s = await seedCompany(db);
  await db.batch(
    replaceTierStatements(db, s.companyId, "SELECT id FROM products WHERE id = ? AND company_id = ?", [s.productId, s.companyId], [
      { min_qty: 100, unit_price_cents: 150 },
    ]),
  );
  assert.deepEqual((await loadProductTiers(db, s.companyId, [s.productId])).get(s.productId), [
    { min_qty: 100, unit_price_cents: 150 },
  ]);
  await db.batch(
    replaceTierStatements(db, s.companyId, "SELECT id FROM products WHERE id = ? AND company_id = ?", [s.productId, s.companyId], []),
  );
  assert.equal((await loadProductTiers(db, s.companyId)).has(s.productId), false);
});

test("pedido: servidor aplica a faixa pela quantidade e grava a origem 'volume'", async () => {
  const db = await freshDb();
  const s = await seedCompany(db);

  const loose = await orderLine(db, s, 6);
  assert.equal(loose.unit_price_cents, 200);
  assert.equal(loose.price_source, "catalog");

  const box = await orderLine(db, s, 24);
  assert.equal(box.unit_price_cents, 180);
  assert.equal(box.price_source, "volume");
  assert.equal(box.list_price_cents, 200);
  assert.equal(box.discount_pct, 10);
  assert.equal(box.total, 24 * 180);

  // Quantidade fora da caixa não bloqueia o pedido (Lei de Postel): só a tela sugere.
  const off = await orderLine(db, s, 13);
  assert.equal(off.unit_price_cents, 180);
  assert.equal(off.total, 13 * 180);

  // Editar a quantidade recalcula o degrau.
  const updated = await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: box.id,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 48 }],
  });
  assert.equal(updated.ok, true);
  assert.equal(one(db, "SELECT unit_price_cents FROM order_items WHERE order_id = ?", box.id).unit_price_cents, 165);
});

test("pedido: regra do cliente mantida até a faixa ficar mais vantajosa", async () => {
  const db = await freshDb();
  const s = await seedCompany(db);
  await saveClientPriceRule(db, s.companyId, { clientId: s.clientId, productId: s.productId, mode: "fixed", fixedPriceCents: 170 });

  const twelve = await orderLine(db, s, 12);
  assert.deepEqual([twelve.unit_price_cents, twelve.price_source], [170, "rule_fixed"]);
  const fortyEight = await orderLine(db, s, 48);
  assert.deepEqual([fortyEight.unit_price_cents, fortyEight.price_source], [165, "volume"]);

  // Preço editado pelo dono não é trocado pela faixa.
  const manual = await orderLine(db, s, 48, { override: { mode: "price", priceCents: 175 }, canOverridePrice: true });
  assert.deepEqual([manual.unit_price_cents, manual.price_source], [175, "manual"]);
});

test("multi-empresa: faixas de outra empresa nunca entram no preço", async () => {
  const db = await freshDb();
  const s1 = await seedCompany(db, { email: "a@atacado.com.br" });
  const s2 = await seedCompany(db, { email: "b@atacado.com.br" });
  // Faixa gravada com company_id da empresa 2 apontando para o produto da empresa 1.
  run(
    db,
    "INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents) VALUES (?, ?, 2, 1)",
    s2.companyId,
    s1.productId,
  );
  const products = await loadCompanyProducts(db, s1.companyId, [s1.productId]);
  assert.deepEqual(products.get(s1.productId).tiers, TIERS.slice().sort((a, b) => a.min_qty - b.min_qty));
  const line = await orderLine(db, s1, 2);
  assert.equal(line.unit_price_cents, 200);
});
