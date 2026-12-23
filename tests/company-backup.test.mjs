// Backup JSON por empresa: exportação sem segredos, prévia sem escrita, restauração
// atômica, idempotente e que nunca toca em outra empresa. SQLite real, contrato do D1.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { exportCompanyBackup, handleRestoreRequest, parseBackup, BACKUP_MAX_BYTES } from "../lib/company-backup.js";
import { ensureSchema } from "../lib/db.js";
import { changeOrderStatusCore } from "../lib/order-workflow.js";

function createD1() {
  const sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  const db = {
    sqlite,
    writes: 0,
    failOn: null,
    prepare(sql) {
      let params = [];
      const exec = () => {
        if (db.failOn?.test(sql)) throw new Error("falha simulada");
        const st = sqlite.prepare(sql);
        if (/^\s*(SELECT|WITH)/i.test(sql) || /RETURNING/i.test(sql)) return { results: st.all(...params), meta: { changes: 0 } };
        db.writes += 1;
        return { results: [], meta: { changes: Number(st.run(...params).changes) } };
      };
      const stmt = {
        bind: (...values) => ((params = values.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))), stmt),
        first: async () => exec().results[0] ?? null,
        all: async () => exec(),
        run: async () => exec(),
        exec,
      };
      return stmt;
    },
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
  return db;
}

const run = (db, sql, ...p) => Number(db.sqlite.prepare(sql).run(...p).lastInsertRowid);
const one = (db, sql, ...p) => db.sqlite.prepare(sql).get(...p);
const rows = (db, sql, ...p) => db.sqlite.prepare(sql).all(...p);

function seedStore(db, owner, name) {
  const s = { id: run(db, "INSERT INTO companies (user_id, name, whatsapp, pix_enabled, pix_key, ntfy_topic, cnpj, theme_accent, catalogo_slug, logo, mime) VALUES (?, ?, '65999990000', 1, ?, 'topico-secreto', '12345678000195', 'emerald', ?, X'010203', 'image/png')", owner, name, `pix-${name}`, `slug-${name}`.toLowerCase().replace(/ /g, "-")) };
  s.client = run(db, "INSERT INTO clients (company_id, name, phone, document, created_at) VALUES (?, 'João D''Água', '65988887777', '12345678909', '2026-01-01 10:00:00')", s.id);
  s.prodA = run(db, "INSERT INTO products (company_id, name, code, price_cents, stock, cost_cents) VALUES (?, 'Cimento', 'A1', 4000, 95, 3000)", s.id);
  s.prodB = run(db, "INSERT INTO products (company_id, name, code, price_cents, stock) VALUES (?, 'Areia', 'B1', 1000, 50)", s.id);
  run(db, "INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents) VALUES (?, ?, 10, 3800)", s.id, s.prodA);
  run(db, "INSERT INTO cliente_produto_precos (company_id, cliente_id, produto_id, pricing_mode, fixed_price_cents) VALUES (?, ?, ?, 'fixed', 3500)", s.id, s.client, s.prodA);
  s.approved = run(db, "INSERT INTO orders (company_id, number, client_id, status, total_cents, created_by, share_token, client_approved_ip_hash, created_at) VALUES (?, 1, ?, 'aprovado', 20000, ?, ?, 'hash-ip-secreto', '2026-02-01 10:00:00')", s.id, s.client, owner, `token-secreto-${s.id}`);
  s.quote = run(db, "INSERT INTO orders (company_id, number, client_id, status, total_cents, created_by, created_at) VALUES (?, 2, ?, 'orcamento', 10000, ?, '2026-02-02 10:00:00')", s.id, s.client, owner);
  run(db, "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES (?, ?, 'Cimento', 'un', 5, 4000)", s.approved, s.prodA);
  run(db, "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES (?, ?, 'Areia', 'un', 10, 1000)", s.quote, s.prodB);
  run(db, "INSERT INTO stock_movements (product_id, delta, reason, order_id, created_by) VALUES (?, -5, 'Pedido 1', ?, ?)", s.prodA, s.approved, owner);
  run(db, "INSERT INTO pedido_parcelas (company_id, pedido_id, numero_parcela, valor_cents, vencimento) VALUES (?, ?, 1, 20000, '2026-03-01')", s.id, s.approved);
  return s;
}

async function stores() {
  const db = createD1();
  await ensureSchema(db, {});
  const user = (email) => run(db, "INSERT INTO users (name, email, password_hash) VALUES (?, ?, 'hash-senha-secreto')", email, email);
  const t = { db, owner: user("dono@a.com"), otherOwner: user("dono@b.com"), seller: user("vend@a.com") };
  t.a = seedStore(db, t.owner, "Loja A");
  t.b = seedStore(db, t.otherOwner, "Loja B");
  run(db, "INSERT INTO company_users (company_id, user_id, role) VALUES (?, ?, 'vendedor')", t.a.id, t.seller);
  t.export = async (id = t.a.id) => JSON.stringify(await exportCompanyBackup(db, id));
  t.call = (text, over = {}) =>
    handleRestoreRequest(db, { userId: t.owner, companyId: t.a.id, pageCompanyId: t.a.id, step: "previa", text, ...over });
  t.restore = async (text, over = {}) => {
    const preview = await t.call(text, over);
    if (preview.status !== 200) return preview;
    return t.call(text, { ...over, step: "aplicar", confirmed: true, token: preview.body.token });
  };
  return t;
}

const TABLES = {
  companies: "SELECT * FROM companies WHERE id = ?",
  clients: "SELECT * FROM clients WHERE company_id = ? ORDER BY id",
  products: "SELECT * FROM products WHERE company_id = ? ORDER BY id",
  tiers: "SELECT * FROM produto_faixas_preco WHERE company_id = ? ORDER BY id",
  prices: "SELECT * FROM cliente_produto_precos WHERE company_id = ? ORDER BY id",
  orders: "SELECT * FROM orders WHERE company_id = ? ORDER BY id",
  items: "SELECT i.* FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.company_id = ? ORDER BY i.id",
  parcels: "SELECT * FROM pedido_parcelas WHERE company_id = ? ORDER BY id",
  moves: "SELECT m.* FROM stock_movements m JOIN products p ON p.id = m.product_id WHERE p.company_id = ? ORDER BY m.id",
  team: "SELECT * FROM company_users WHERE company_id = ? ORDER BY user_id",
};
const dump = (db, id) => JSON.stringify(Object.fromEntries(Object.entries(TABLES).map(([k, sql]) => [k, rows(db, sql, id)])));
// Conteúdo que o backup promete devolver, sem ids nem carimbos.
const content = async (t, id = t.a.id) => {
  const b = await exportCompanyBackup(t.db, id);
  const strip = (list) => list.map(({ id: _i, order_id: _o, product_id: _p, client_id: _c, ...rest }) => rest);
  const out = { company: { ...b.company, id: 0 } };
  for (const key of ["products", "priceTiers", "clients", "clientPrices", "orders", "orderItems", "installments", "stockMovements"]) out[key] = strip(b[key]);
  return out;
};

test("exportação: completa, só da empresa pedida e sem senha, token ou segredo", async () => {
  const t = await stores();
  const text = await t.export();
  const backup = JSON.parse(text);
  assert.equal(backup.format, "gumo-flow-backup");
  assert.deepEqual(
    [backup.products.length, backup.priceTiers.length, backup.clients.length, backup.clientPrices.length, backup.orders.length, backup.orderItems.length, backup.installments.length],
    [2, 1, 1, 1, 2, 2, 1],
  );
  assert.equal(backup.company.pix_key, "pix-Loja A");
  assert.equal(backup.company.logo.base64, "AQID");
  for (const secret of ["Loja B", "token-secreto", "hash-ip-secreto", "topico-secreto", "hash-senha", "dono@"]) assert.ok(!text.includes(secret), secret);
});

test("prévia: mostra o resumo e não escreve nada", async () => {
  const t = await stores();
  const text = await t.export();
  run(t.db, "UPDATE products SET price_cents = 1 WHERE id = ?", t.a.prodA);
  run(t.db, "UPDATE companies SET pix_key = 'outra' WHERE id = ?", t.a.id);
  run(t.db, "INSERT INTO clients (company_id, name) VALUES (?, 'Cliente novo')", t.a.id);
  t.db.writes = 0;
  const before = dump(t.db, t.a.id);
  const { status, body } = await t.call(text);
  assert.equal(status, 200);
  assert.equal(t.db.writes, 0);
  assert.equal(dump(t.db, t.a.id), before);
  assert.deepEqual(body.summary.products, { total: 2, create: 0, update: 2, keep: 0 });
  assert.deepEqual(body.summary.clients, { total: 1, create: 0, update: 1, keep: 1 });
  assert.ok(body.summary.settings.includes("Pix"));
  assert.ok(body.token);
});

test("aplicar exige a confirmação e o código da prévia do mesmo arquivo", async () => {
  const t = await stores();
  const text = await t.export();
  const { body } = await t.call(text);
  const before = dump(t.db, t.a.id);
  assert.equal((await t.call(text, { step: "aplicar", token: body.token })).status, 400);
  assert.equal((await t.call(text, { step: "aplicar", confirmed: true })).status, 409);
  const other = JSON.parse(text);
  other.products[0].price_cents = 7;
  assert.equal((await t.call(JSON.stringify(other), { step: "aplicar", confirmed: true, token: body.token })).status, 409);
  run(t.db, "INSERT INTO clients (company_id, name) VALUES (?, 'Entrou depois da prévia')", t.a.id);
  assert.equal((await t.call(text, { step: "aplicar", confirmed: true, token: body.token })).status, 409);
  run(t.db, "DELETE FROM clients WHERE name = 'Entrou depois da prévia'");
  assert.equal(dump(t.db, t.a.id), before);
});

test("restaura preços, clientes, pedidos, parcelas e configurações e mantém o que é novo", async () => {
  const t = await stores();
  const text = await t.export();
  const expected = await content(t);
  run(t.db, "UPDATE products SET price_cents = 1, name = 'X' WHERE company_id = ?", t.a.id);
  run(t.db, "DELETE FROM produto_faixas_preco WHERE company_id = ?", t.a.id);
  run(t.db, "UPDATE clients SET name = 'Trocado' WHERE id = ?", t.a.client);
  run(t.db, "UPDATE pedido_parcelas SET status = 'pago' WHERE company_id = ?", t.a.id);
  run(t.db, "UPDATE companies SET name = 'Nome errado', pix_key = 'golpe', logo = NULL, mime = NULL WHERE id = ?", t.a.id);
  run(t.db, "UPDATE order_items SET quantity = 99 WHERE order_id = ?", t.a.quote);
  const newProduct = run(t.db, "INSERT INTO products (company_id, name, code) VALUES (?, 'Novo', 'N1')", t.a.id);
  run(t.db, "INSERT INTO cliente_produto_precos (company_id, cliente_id, produto_id, pricing_mode, fixed_price_cents) VALUES (?, ?, ?, 'fixed', 5)", t.a.id, t.a.client, newProduct);
  const fresh = run(t.db, "INSERT INTO orders (company_id, number, client_id) VALUES (?, 3, ?)", t.a.id, t.a.client);

  assert.equal((await t.restore(text)).status, 200);
  const after = await content(t);
  assert.ok(one(t.db, "SELECT 1 FROM orders WHERE id = ?", fresh), "pedido novo continua");
  after.orders = after.orders.filter((o) => o.number !== 3);
  after.products = after.products.filter((p) => p.code !== "N1");
  assert.equal(after.clientPrices.length, 2, "preço de produto novo continua");
  after.clientPrices = after.clientPrices.filter((r) => r.fixed_price_cents !== 5);
  assert.deepEqual(after, expected);
  const company = one(t.db, "SELECT ntfy_topic, cnpj, catalogo_slug, user_id FROM companies WHERE id = ?", t.a.id);
  assert.deepEqual({ ...company }, { ntfy_topic: "topico-secreto", cnpj: "12345678000195", catalogo_slug: "slug-loja-a", user_id: t.owner });
  assert.equal(one(t.db, "SELECT share_token FROM orders WHERE id = ?", t.a.approved).share_token, `token-secreto-${t.a.id}`);
});

test("registros apagados voltam com os vínculos certos", async () => {
  const t = await stores();
  const text = await t.export();
  const expected = await content(t);
  for (const sql of [
    "DELETE FROM stock_movements WHERE product_id IN (SELECT id FROM products WHERE company_id = ?)",
    "DELETE FROM orders WHERE company_id = ?",
    "DELETE FROM products WHERE company_id = ?",
    "DELETE FROM clients WHERE company_id = ?",
  ]) run(t.db, sql, t.a.id);
  // Ids antigos ocupados por outra loja: a restauração não pode reaproveitá-los.
  const bBefore = dump(t.db, t.b.id);
  const result = await t.restore(text);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(await content(t), expected);
  assert.equal(one(t.db, "SELECT c.company_id AS c FROM orders o JOIN clients c ON c.id = o.client_id WHERE o.company_id = ? AND o.number = 1", t.a.id).c, t.a.id);
  assert.equal(dump(t.db, t.b.id), bBefore);
});

test("idempotente: restaurar duas vezes dá o mesmo resultado, sem duplicar", async () => {
  const t = await stores();
  const text = await t.export();
  run(t.db, "DELETE FROM stock_movements WHERE order_id = ?", t.a.approved);
  run(t.db, "DELETE FROM orders WHERE company_id = ?", t.a.id);
  run(t.db, "DELETE FROM clients WHERE company_id = ?", t.a.id);
  assert.equal((await t.restore(text)).status, 200);
  const first = await content(t);
  const counts = () => Object.values(TABLES).map((sql) => rows(t.db, sql, t.a.id).length);
  const firstCounts = counts();
  assert.equal((await t.restore(text)).status, 200);
  assert.deepEqual(await content(t), first);
  assert.deepEqual(counts(), firstCounts);
});

test("isolamento: arquivo adulterado com ids da outra loja nunca muda a outra loja", async () => {
  const t = await stores();
  const bBefore = dump(t.db, t.b.id);
  const forged = JSON.parse(await t.export());
  const map = { [t.a.client]: t.b.client };
  forged.clients[0].id = t.b.client;
  forged.clientPrices[0].client_id = map[t.a.client];
  forged.clientPrices[0].product_id = t.b.prodA;
  forged.products[0].id = t.b.prodA;
  forged.priceTiers[0].product_id = t.b.prodA;
  forged.products[0].price_cents = 1;
  forged.products[0].company_id = t.b.id;
  forged.orders.forEach((o, i) => {
    o.client_id = t.b.client;
    o.company_id = t.b.id;
    o.id = [t.b.approved, t.b.quote][i];
  });
  forged.orderItems[0].order_id = t.b.approved;
  forged.orderItems[1].order_id = t.b.quote;
  forged.orderItems[0].product_id = t.b.prodA;
  forged.installments[0].order_id = t.b.approved;
  forged.stockMovements[0].order_id = t.b.approved;
  forged.stockMovements[0].product_id = t.b.prodA;
  const result = await t.restore(JSON.stringify(forged));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(dump(t.db, t.b.id), bBefore);
  assert.equal(one(t.db, "SELECT price_cents FROM products WHERE company_id = ? AND code = 'A1'", t.a.id).price_cents, 1);
});

test("isolamento: backup de outra empresa, empresa trocada em outra aba e quem não é dono", async () => {
  const t = await stores();
  const [aBefore, bBefore] = [dump(t.db, t.a.id), dump(t.db, t.b.id)];
  const ofB = await t.export(t.b.id);
  assert.equal((await t.call(ofB)).status, 409);
  const ofA = await t.export();
  assert.equal((await t.call(ofA, { pageCompanyId: t.b.id })).status, 409);
  for (const userId of [t.seller, t.otherOwner]) {
    for (const step of ["previa", "aplicar"]) assert.equal((await t.call(ofA, { userId, step, confirmed: true, token: "x" })).status, 403);
  }
  assert.equal((await t.call(ofA, { userId: null })).status, 401);
  assert.deepEqual([dump(t.db, t.a.id), dump(t.db, t.b.id)], [aBefore, bBefore]);
});

test("transação: falha no meio desfaz tudo", async () => {
  const t = await stores();
  const text = await t.export();
  run(t.db, "UPDATE products SET price_cents = 1 WHERE company_id = ?", t.a.id);
  const before = dump(t.db, t.a.id);
  t.db.failOn = /INSERT INTO pedido_parcelas/;
  const failed = await t.restore(text);
  assert.equal(failed.status, 500);
  assert.equal(failed.cause.message, "falha simulada");
  t.db.failOn = null;
  assert.equal(dump(t.db, t.a.id), before);
});

test("estoque: pedido separado depois do backup volta a orçamento sem baixa em dobro", async () => {
  const t = await stores();
  const text = await t.export();
  const change = (target) => changeOrderStatusCore(t.db, { companyId: t.a.id, orderId: t.a.quote, target, userId: t.owner });
  const stockB = () => one(t.db, "SELECT stock FROM products WHERE id = ?", t.a.prodB).stock;
  const separate = async () => {
    for (const target of ["aprovado", "separacao"]) assert.equal((await change(target)).ok, true);
  };
  await separate();
  assert.equal(stockB(), 40);
  assert.equal((await t.restore(text)).status, 200);
  assert.equal(stockB(), 50);
  await separate();
  assert.equal(stockB(), 40);
  assert.equal((await change("cancelado")).ok, true);
  assert.equal(stockB(), 50);
});

test("estoque: desconta o que saiu em pedidos criados depois do backup", async () => {
  const t = await stores();
  const text = await t.export();
  const id = run(t.db, "INSERT INTO orders (company_id, number, client_id, status) VALUES (?, 3, ?, 'aprovado')", t.a.id, t.a.client);
  run(t.db, "INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (?, -7, 'Pedido 3', ?)", t.a.prodB, id);
  run(t.db, "UPDATE products SET stock = 0 WHERE id = ?", t.a.prodB);
  await t.restore(text);
  assert.equal(one(t.db, "SELECT stock FROM products WHERE id = ?", t.a.prodB).stock, 43);
});

test("códigos trocados entre produtos voltam; código tomado por produto novo é recusado", async () => {
  const t = await stores();
  const text = await t.export();
  const code = (id, value) => run(t.db, "UPDATE products SET code = ? WHERE id = ?", value, id);
  code(t.a.prodA, "tmp"); code(t.a.prodB, "A1"); code(t.a.prodA, "B1");
  assert.equal((await t.restore(text)).status, 200);
  assert.equal(one(t.db, "SELECT code FROM products WHERE id = ?", t.a.prodA).code, "A1");
  code(t.a.prodA, "ZZ");
  run(t.db, "INSERT INTO products (company_id, name, code) VALUES (?, 'Novo', 'A1')", t.a.id);
  const refused = await t.call(text);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /A1/);
});

test("validação: arquivo estranho, versão futura, referência quebrada e valor inválido", async () => {
  const t = await stores();
  const good = JSON.parse(await t.export());
  const bad = (change) => {
    const copy = structuredClone(good);
    change(copy);
    return parseBackup(JSON.stringify(copy)).ok;
  };
  assert.equal(parseBackup("{").ok, false);
  assert.equal(parseBackup("[]").ok, false);
  assert.equal(parseBackup("null").ok, false);
  assert.equal(parseBackup(" ".repeat(BACKUP_MAX_BYTES + 1)).ok, false);
  const cases = {
    versao: (b) => (b.version = 99),
    formato: (b) => (b.format = "x"),
    lista: (b) => delete b.orders,
    preco: (b) => (b.products[0].price_cents = -1),
    fracao: (b) => (b.products[0].price_cents = 1.5),
    status: (b) => (b.orders[0].status = "hackeado"),
    cliente: (b) => (b.orders[0].client_id = 999999),
    item: (b) => (b.orderItems[0].order_id = 999999),
    numero: (b) => (b.orders[1].number = b.orders[0].number),
    codigo: (b) => (b.products[1].code = b.products[0].code),
    objeto: (b) => (b.clients[0].name = { x: 1 }),
    data: (b) => (b.orders[0].created_at = "ontem"),
    logo: (b) => (b.company.logo = { mime: "image/svg+xml", base64: "AQID" }),
    faixa: (b) => (b.priceTiers[0].min_qty = 1),
  };
  for (const [name, change] of Object.entries(cases)) assert.equal(bad(change), false, name);
  assert.equal(bad(() => {}), true);
});
