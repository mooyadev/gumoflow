// Documento comercial (v1.14.0): validade, frete/serviços, mensagem do WhatsApp,
// "Converter em Pedido" com guarda atômica de estoque, migração v9 e o novo PDF
// (1 página e 3+ páginas, sem cortar blocos). SQLite real (node:sqlite) no formato do D1.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PDFDocument } from "pdf-lib";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import {
  addDaysIso,
  buildCommercialMessage,
  buildWhatsAppLink,
  computeDocumentTotals,
  defaultValidUntil,
  formatIsoDateBr,
  isQuoteExpired,
  normalizeOrderExtras,
  quoteValidUntil,
} from "../lib/order-commercial.js";
import { buildCommercialPdf, PAGE, wrapWords } from "../lib/order-pdf-layout.js";
import { changeOrderStatusCore, convertQuoteToOrderCore, createOrderCore, updateOrderCore } from "../lib/order-workflow.js";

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

const TODAY = "2026-12-21";

function seedCompany(db, { email = "dono@doc.com.br", stock = 10 } = {}) {
  const userId = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", email).lastInsertRowid);
  const companyId = Number(run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Loja Doc')", userId).lastInsertRowid);
  const clientId = Number(
    run(db, "INSERT INTO clients (company_id, name, phone) VALUES (?, 'Cliente Doc', '(65) 99999-0000')", companyId).lastInsertRowid,
  );
  const productId = Number(
    run(db, "INSERT INTO products (company_id, name, code, price_cents, stock) VALUES (?, 'Caixa', 'CX', 1000, ?)", companyId, stock)
      .lastInsertRowid,
  );
  return { userId, companyId, clientId, productId };
}

async function quote(db, s, { quantity = 2, extras } = {}) {
  const created = await createOrderCore(db, {
    companyId: s.companyId,
    userId: s.userId,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity }],
    extras,
    today: TODAY,
  });
  assert.equal(created.ok, true, created.error);
  return created.id;
}

// ---------------------------------------------------------------------------
// Regras puras
// ---------------------------------------------------------------------------
test("validade: padrão de 7 dias, fallback para orçamentos antigos e vencimento", () => {
  assert.equal(defaultValidUntil(TODAY), "2026-12-28");
  assert.equal(addDaysIso("2026-12-30", 3), "2027-01-02");
  assert.equal(quoteValidUntil({ valid_until: "2027-01-10", created_at: "2026-12-01 10:00:00" }), "2027-01-10");
  assert.equal(quoteValidUntil({ valid_until: null, created_at: "2026-12-01 10:00:00" }), "2026-12-08");
  assert.equal(isQuoteExpired({ status: "orcamento", valid_until: "2026-12-20" }, TODAY), true);
  assert.equal(isQuoteExpired({ status: "orcamento", valid_until: TODAY }, TODAY), false);
  assert.equal(isQuoteExpired({ status: "aprovado", valid_until: "2026-01-01" }, TODAY), false);
  assert.equal(formatIsoDateBr("2026-12-28"), "28/12/2026");
});

test("extras: frete, serviços, validade e observações validados sem travar o padrão", () => {
  assert.deepEqual(normalizeOrderExtras({}, { today: TODAY }), {
    ok: true,
    extras: { freteCents: 0, servicosCents: 0, validUntil: "2026-12-28", observacoes: null },
  });
  assert.equal(normalizeOrderExtras({ freteCents: -1 }, { today: TODAY }).ok, false);
  assert.equal(normalizeOrderExtras({ servicosCents: 1.5 }, { today: TODAY }).ok, false);
  assert.equal(normalizeOrderExtras({ validUntil: "2026-12-20" }, { today: TODAY }).ok, false);
  assert.equal(normalizeOrderExtras({ validUntil: "2026-02-30" }, { today: TODAY }).ok, false);
  assert.equal(normalizeOrderExtras({ validUntil: "2028-01-01" }, { today: TODAY }).ok, false);
  // Ao editar, a validade já gravada (mesmo vencida) pode ser mantida.
  assert.equal(normalizeOrderExtras({ validUntil: "2026-12-10" }, { today: TODAY, minDate: "2026-12-10" }).ok, true);
  assert.equal(normalizeOrderExtras({ observacoes: "x".repeat(1001) }, { today: TODAY }).ok, false);
});

test("totais: subtotal pelo catálogo, descontos, frete e serviços", () => {
  const totals = computeDocumentTotals(
    [
      { quantity: 2, unit_price_cents: 900, list_price_cents: 1000 },
      { quantity: 1, unit_price_cents: 500, list_price_cents: null },
    ],
    { freteCents: 300, servicosCents: 200 },
  );
  assert.deepEqual(totals, {
    grossCents: 2500,
    discountCents: 200,
    itemsNetCents: 2300,
    freteCents: 300,
    servicosCents: 200,
    totalCents: 2800,
  });
});

test("WhatsApp: mensagem profissional com resumo, total e validade", () => {
  const text = buildCommercialMessage({
    clientName: "Maria",
    companyName: "Loja Doc",
    status: "orcamento",
    number: 7,
    itemCount: 3,
    totalCents: 123456,
    validUntil: "2026-12-28",
    shareUrl: "https://flow.gumovibetech.com.br/p/abc",
  });
  assert.match(text, /^Olá, Maria!/);
  assert.match(text, /orçamento nº 0007 da Loja Doc/);
  assert.match(text, /3 itens/);
  assert.match(text, /Total: R\$ 1\.234,56/);
  assert.match(text, /Válido até 28\/12\/2026/);
  assert.match(text, /https:\/\/flow\.gumovibetech\.com\.br\/p\/abc/);
  const order = buildCommercialMessage({ status: "aprovado", number: 1, itemCount: 1, totalCents: 100 });
  assert.doesNotMatch(order, /Válido até/);
  assert.match(order, /pedido nº 0001/);

  const link = buildWhatsAppLink("(65) 99999-0000", "Olá & até");
  assert.equal(link, `https://wa.me/5565999990000?text=${encodeURIComponent("Olá & até")}`);
  assert.match(buildWhatsAppLink("", "x"), /^https:\/\/wa\.me\/\?text=/);
});

// ---------------------------------------------------------------------------
// Banco e fluxo
// ---------------------------------------------------------------------------
test("migração v9: colunas do documento e subida a partir da v8", async () => {
  const db = await freshDb();
  assert.equal(SCHEMA_VERSION, 12);
  const sql = String(one(db, "SELECT sql FROM sqlite_master WHERE name = 'orders'").sql);
  assert.match(sql, /\bvalid_until TEXT/);
  assert.match(sql, /\bfrete_cents INTEGER NOT NULL DEFAULT 0/);
  assert.match(sql, /\bservicos_cents INTEGER NOT NULL DEFAULT 0/);
  assert.match(sql, /\bobservacoes TEXT/);
  run(db, "UPDATE app_meta SET value = '8' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
});

test("orçamento: total inclui frete e serviços; editar sem extras mantém os valores", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const id = await quote(db, s, {
    extras: { freteCents: 1500, servicosCents: 2500, validUntil: "2027-01-05", observacoes: "Entrega sexta" },
  });
  let row = one(db, "SELECT total_cents, valid_until, frete_cents, servicos_cents, observacoes FROM orders WHERE id = ?", id);
  assert.deepEqual({ ...row }, {
    total_cents: 2 * 1000 + 1500 + 2500,
    valid_until: "2027-01-05",
    frete_cents: 1500,
    servicos_cents: 2500,
    observacoes: "Entrega sexta",
  });

  const kept = await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: id,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 3 }],
    today: TODAY,
  });
  assert.equal(kept.ok, true, kept.error);
  row = one(db, "SELECT total_cents, frete_cents, observacoes FROM orders WHERE id = ?", id);
  assert.equal(row.total_cents, 3000 + 4000);
  assert.equal(row.observacoes, "Entrega sexta");

  const invalid = await createOrderCore(db, {
    companyId: s.companyId,
    userId: s.userId,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 1 }],
    extras: { validUntil: "2020-01-01" },
    today: TODAY,
  });
  assert.equal(invalid.ok, false);
});

test("orçamento antigo (sem validade gravada) continua editável mesmo vencido", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const id = await quote(db, s);
  run(db, "UPDATE orders SET valid_until = NULL, created_at = '2026-11-01 10:00:00' WHERE id = ?", id);
  const updated = await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: id,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 1 }],
    extras: { validUntil: "2026-11-08" },
    today: TODAY,
  });
  assert.equal(updated.ok, true, updated.error);
});

test("Converter em Pedido: 1 clique, confere estoque na mesma instrução e não baixa", async () => {
  const db = await freshDb();
  const s = seedCompany(db, { stock: 5 });
  const ok = await quote(db, s, { quantity: 5 });
  const converted = await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: ok, userId: s.userId });
  assert.equal(converted.ok, true);
  assert.equal(one(db, "SELECT status FROM orders WHERE id = ?", ok).status, "aprovado");
  assert.equal(one(db, "SELECT stock FROM products WHERE id = ?", s.productId).stock, 5);

  // Segundo clique (aba antiga): não converte de novo.
  const again = await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: ok });
  assert.deepEqual([again.ok, again.reason], [false, "not_quote"]);

  // Falta estoque: nada muda.
  const short = await quote(db, s, { quantity: 6 });
  const blocked = await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: short });
  assert.deepEqual([blocked.ok, blocked.reason], [false, "stock"]);
  assert.equal(one(db, "SELECT status FROM orders WHERE id = ?", short).status, "orcamento");

  // Estoque sai entre a leitura e a gravação: a guarda atômica barra.
  const race = await quote(db, s, { quantity: 4 });
  run(db, "UPDATE products SET stock = 3 WHERE id = ?", s.productId);
  assert.equal((await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: race })).reason, "stock");

  // Outra empresa não converte.
  const other = seedCompany(db, { email: "outra@doc.com.br" });
  assert.equal((await convertQuoteToOrderCore(db, { companyId: other.companyId, orderId: race })).reason, "not_found");

  // A mudança comum de status (sem requireStock) segue igual à de antes.
  run(db, "UPDATE products SET stock = 0 WHERE id = ?", s.productId);
  assert.equal((await changeOrderStatusCore(db, { companyId: s.companyId, orderId: race, target: "aprovado" })).ok, true);
});

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------
const ORDER = {
  number: 12,
  status: "orcamento",
  created_at: "2026-12-21 13:00:00",
  valid_until: "2026-12-28",
  client_name: "Construtora Vale Verde Ltda",
  client_document: "12345678000190",
  client_ie: "13.456.789-0",
  client_phone: "(65) 99999-0000",
  client_address: "Rua das Acácias, 120 - Cuiabá/MT",
  client_reference: "Portão azul",
  frete_cents: 4500,
  servicos_cents: 12000,
  observacoes: "Entrega em 5 dias úteis 🚚 — pagamento na entrega.",
};

function items(n) {
  return Array.from({ length: n }, (_, i) => ({
    product_id: i + 1,
    description: `Produto de teste com nome comprido para quebrar linha número ${i + 1} ✨`,
    unit: "un",
    quantity: i + 1,
    unit_price_cents: 900,
    list_price_cents: i % 2 ? 1000 : null,
    sku: `SKU-${i}`,
    marca: "Marca",
  }));
}

test("PDF: orçamento curto cabe em 1 página A4 e ignora caracteres fora da fonte", async () => {
  const list = items(2);
  const { bytes, pageCount } = await buildCommercialPdf({
    modelo: "orcamento",
    order: { ...ORDER, total_cents: 2700 + 16500 },
    items: list,
    company: { name: "Loja Doc", cnpj: "11222333000181" },
  });
  assert.equal(pageCount, 1);
  const parsed = await PDFDocument.load(bytes);
  const [page] = parsed.getPages();
  assert.deepEqual([Math.round(page.getWidth()), Math.round(page.getHeight())], [Math.round(PAGE.width), Math.round(PAGE.height)]);
  assert.match(parsed.getTitle(), /Orçamento 0012/);
});

test("PDF: pedido longo pagina em 3+ páginas sem perder itens", async () => {
  const list = items(24);
  const { bytes, pageCount } = await buildCommercialPdf({
    modelo: "pedido",
    order: { ...ORDER, status: "aprovado", total_cents: 999999 },
    items: list,
    company: { name: "Loja Doc", pix_enabled: 1, pix_key: "financeiro@doc.com.br", pix_city: "Cuiaba" },
  });
  assert.ok(pageCount >= 3, `esperava 3+ páginas, veio ${pageCount}`);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), pageCount);
});

test("PDF: quebra por palavras sem estourar a largura", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont("Helvetica");
  const lines = wrapWords(font, "Parafuso sextavado zincado de alta resistência para estruturas metálicas pesadas", 10, 120, 3);
  assert.equal(lines.length, 3);
  for (const line of lines) assert.ok(font.widthOfTextAtSize(line, 10) <= 120.5, line);
  assert.match(lines[2], /\.\.\.$/);
});

test("governança: PDF e ações sem dangerouslySetInnerHTML", () => {
  for (const file of ["../lib/order-pdf-layout.js", "../app/(app)/pedidos/[id]/share-actions.js", "../app/(app)/pedidos/[id]/page.js"]) {
    assert.equal(fs.readFileSync(new URL(file, import.meta.url), "utf8").includes("dangerouslySetInnerHTML"), false, file);
  }
});
