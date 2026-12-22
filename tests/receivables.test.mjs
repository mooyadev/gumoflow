// Condições de pagamento, parcelas (recebíveis), comissão e migração v10 (v1.15.0).
// SQLite real (node:sqlite) no formato do D1, como os demais testes de fluxo.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import {
  allowsPixQr,
  buildInstallmentPlan,
  commissionCents,
  installmentBucket,
  normalizePaymentTerms,
  normalizeReceivableFilter,
  normalizeSalesInfo,
  PAYMENT_TERM_KEYS,
  PAYMENT_TERMS,
  paymentTermsSummary,
  splitInstallments,
} from "../lib/payment-terms.js";
import {
  commissionByVendor,
  listReceivables,
  loadOrderInstallments,
  markInstallmentPaid,
} from "../lib/receivables.js";
import { changeOrderStatusCore, convertQuoteToOrderCore, createOrderCore, updateOrderCore } from "../lib/order-workflow.js";
import { approvePublicQuoteCore } from "../lib/share-link.js";
import { buildCommercialPdf } from "../lib/order-pdf-layout.js";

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
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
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

const TODAY = "2026-12-21";

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

function seedCompany(db, { email = "dono@rec.com.br", price = 1000, stock = 100 } = {}) {
  const userId = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", email).lastInsertRowid);
  const companyId = Number(run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Loja')", userId).lastInsertRowid);
  const clientId = Number(run(db, "INSERT INTO clients (company_id, name) VALUES (?, 'Cliente')", companyId).lastInsertRowid);
  const productId = Number(
    run(db, "INSERT INTO products (company_id, name, code, price_cents, stock) VALUES (?, 'Item', ?, ?, ?)", companyId, `C${email}`, price, stock)
      .lastInsertRowid,
  );
  return { userId, companyId, clientId, productId };
}

async function quote(db, s, { quantity = 1, extras = {} } = {}) {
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
// Divisão de centavos
// ---------------------------------------------------------------------------
test("parcelas: soma exata, centavos que sobram vão para a última", () => {
  assert.deepEqual(splitInstallments(10000, 3), [3333, 3333, 3334]);
  assert.deepEqual(splitInstallments(10001, 3), [3333, 3333, 3335]);
  assert.deepEqual(splitInstallments(10002, 3), [3334, 3334, 3334]);
  assert.deepEqual(splitInstallments(999, 2), [499, 500]);
  assert.deepEqual(splitInstallments(1, 3), [0, 0, 1]);
  assert.deepEqual(splitInstallments(0, 2), [0, 0]);
  assert.deepEqual(splitInstallments(12345, 1), [12345]);
  assert.throws(() => splitInstallments(10.5, 2));
  assert.throws(() => splitInstallments(-1, 2));
  assert.throws(() => splitInstallments(100, 0));
});

test("parcelas: soma sempre igual ao total (varredura de valores e quantidades)", () => {
  for (let total = 0; total <= 5000; total += 7) {
    for (let n = 1; n <= 12; n += 1) {
      const values = splitInstallments(total, n);
      assert.equal(values.length, n);
      assert.equal(values.reduce((a, b) => a + b, 0), total, `${total} em ${n}`);
      assert.ok(values.every((v) => Number.isInteger(v) && v >= 0));
      // Só a última difere, e no máximo em n-1 centavos.
      assert.ok(values.slice(0, -1).every((v) => v === values[0]));
      assert.ok(values[n - 1] - values[0] < n);
    }
  }
});

test("plano: vencimentos por condição a partir da confirmação", () => {
  assert.deepEqual(buildInstallmentPlan({ totalCents: 10000, terms: "30_60_90", baseDate: TODAY }), [
    { numero: 1, valorCents: 3333, vencimento: "2027-01-20" },
    { numero: 2, valorCents: 3333, vencimento: "2027-02-19" },
    { numero: 3, valorCents: 3334, vencimento: "2027-03-21" },
  ]);
  assert.deepEqual(buildInstallmentPlan({ totalCents: 5001, terms: "30_60", baseDate: TODAY }), [
    { numero: 1, valorCents: 2500, vencimento: "2027-01-20" },
    { numero: 2, valorCents: 2501, vencimento: "2027-02-19" },
  ]);
  assert.deepEqual(buildInstallmentPlan({ totalCents: 777, terms: "A_VISTA_PIX", baseDate: TODAY }), [
    { numero: 1, valorCents: 777, vencimento: TODAY },
  ]);
  assert.equal(buildInstallmentPlan({ totalCents: 777, terms: "30_DIAS", baseDate: TODAY })[0].vencimento, "2027-01-20");
  assert.equal(buildInstallmentPlan({ totalCents: 777, terms: "FIADO", baseDate: TODAY })[0].vencimento, "2027-01-20");
  // Condição desconhecida/antiga cai no à vista; total zero não gera recebível.
  assert.equal(buildInstallmentPlan({ totalCents: 500, terms: null, baseDate: TODAY }).length, 1);
  assert.deepEqual(buildInstallmentPlan({ totalCents: 0, terms: "30_60_90", baseDate: TODAY }), []);
});

test("condições: presets, validação, resumo do PDF e comissão", () => {
  assert.deepEqual(PAYMENT_TERM_KEYS, ["A_VISTA_PIX", "30_DIAS", "30_60", "30_60_90", "FIADO"]);
  assert.deepEqual(
    PAYMENT_TERM_KEYS.map((key) => PAYMENT_TERMS[key].chip),
    ["À vista Pix", "30d", "30/60", "30/60/90", "Fiado"],
  );
  assert.equal(normalizePaymentTerms(""), "A_VISTA_PIX");
  assert.equal(normalizePaymentTerms("30_60_90"), "30_60_90");
  assert.equal(normalizePaymentTerms("45_DIAS"), null);
  assert.equal(paymentTermsSummary("30_60_90", 10000), "30/60/90 dias · 3x (R$ 33,33 + R$ 33,33 + R$ 33,34)");
  assert.equal(paymentTermsSummary("30_60", 10000), "30/60 dias · 2x de R$ 50,00");
  assert.equal(paymentTermsSummary("A_VISTA_PIX", 10000), "À vista (Pix)");

  assert.deepEqual(normalizeSalesInfo({ vendedorNome: "  Ana   Souza ", comissaoPct: "2,5" }), {
    ok: true,
    sales: { vendedorNome: "Ana Souza", comissaoPct: 2.5 },
  });
  assert.deepEqual(normalizeSalesInfo({}), { ok: true, sales: { vendedorNome: null, comissaoPct: 0 } });
  assert.equal(normalizeSalesInfo({ comissaoPct: 101 }).ok, false);
  assert.equal(normalizeSalesInfo({ comissaoPct: "abc" }).ok, false);
  assert.equal(normalizeSalesInfo({ vendedorNome: "x".repeat(81) }).ok, false);

  // Comissão sobre os itens (sem frete/serviços), arredondada ao centavo.
  assert.equal(commissionCents({ totalCents: 11000, freteCents: 1000, comissaoPct: 5 }), 500);
  assert.equal(commissionCents({ totalCents: 3333, comissaoPct: 2.5 }), 83);
  assert.equal(commissionCents({ totalCents: 3333, comissaoPct: 0 }), 0);
});

test("recebíveis: situação da parcela e filtro padrão", () => {
  assert.equal(installmentBucket({ status: "pago", vencimento: "2020-01-01" }, TODAY), "pago");
  assert.equal(installmentBucket({ status: "pendente", vencimento: "2026-12-20" }, TODAY), "atrasado");
  assert.equal(installmentBucket({ status: "pendente", vencimento: TODAY }, TODAY), "hoje");
  assert.equal(installmentBucket({ status: "pendente", vencimento: "2026-12-22" }, TODAY), "pendente");
  assert.equal(normalizeReceivableFilter("atrasadas"), "atrasadas");
  assert.equal(normalizeReceivableFilter("<script>"), "pendentes");
});

// ---------------------------------------------------------------------------
// Banco (migração v10 e fluxo)
// ---------------------------------------------------------------------------
test("migração v10: colunas do pedido, tabela de parcelas com CHECK e subida a partir da v9", async () => {
  const db = await freshDb();
  assert.ok(SCHEMA_VERSION >= 10);
  const orders = String(one(db, "SELECT sql FROM sqlite_master WHERE name = 'orders'").sql);
  assert.match(orders, /\bpayment_terms TEXT/);
  assert.match(orders, /\bvendedor_nome TEXT/);
  assert.match(orders, /\bcomissao_pct REAL DEFAULT 0/);
  const parcelas = String(one(db, "SELECT sql FROM sqlite_master WHERE name = 'pedido_parcelas'").sql);
  assert.match(parcelas, /status IN \('pendente', 'pago', 'atrasado'\)/);
  assert.ok(one(db, "SELECT name FROM sqlite_master WHERE name = 'idx_parcelas_pedido_numero'"));
  assert.throws(() =>
    run(db, "INSERT INTO pedido_parcelas (company_id, pedido_id, numero_parcela, valor_cents, vencimento, status) VALUES (1, 1, 1, 1, '2026-01-01', 'quitado')"),
  );

  // Banco na v9 sem as colunas: sobe para a v10 sem refazer nada.
  run(db, "DROP TABLE pedido_parcelas");
  run(db, "UPDATE app_meta SET value = '9' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
  assert.ok(one(db, "SELECT name FROM sqlite_master WHERE name = 'pedido_parcelas'"));
});

test("confirmar pedido 30/60/90 gera 3 parcelas com soma exata; repetir não duplica", async () => {
  const db = await freshDb();
  const s = seedCompany(db, { price: 3333 });
  const id = await quote(db, s, {
    quantity: 3,
    extras: { paymentTerms: "30_60_90", vendedorNome: "Ana", comissaoPct: 5, freteCents: 1 },
  });
  const order = one(db, "SELECT total_cents, payment_terms, vendedor_nome, comissao_pct FROM orders WHERE id = ?", id);
  assert.deepEqual({ ...order }, { total_cents: 10000, payment_terms: "30_60_90", vendedor_nome: "Ana", comissao_pct: 5 });
  // Orçamento não gera recebível.
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM pedido_parcelas").n, 0);

  const converted = await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: id, userId: s.userId, today: TODAY });
  assert.equal(converted.ok, true);
  const parcelas = rows(db, "SELECT numero_parcela, valor_cents, vencimento, status FROM pedido_parcelas WHERE pedido_id = ? ORDER BY numero_parcela", id);
  assert.deepEqual(
    parcelas.map((p) => ({ ...p })),
    [
      { numero_parcela: 1, valor_cents: 3333, vencimento: "2027-01-20", status: "pendente" },
      { numero_parcela: 2, valor_cents: 3333, vencimento: "2027-02-19", status: "pendente" },
      { numero_parcela: 3, valor_cents: 3334, vencimento: "2027-03-21", status: "pendente" },
    ],
  );
  assert.equal(parcelas.reduce((sum, p) => sum + p.valor_cents, 0), 10000);

  // Avançar etapas não gera de novo.
  await changeOrderStatusCore(db, { companyId: s.companyId, orderId: id, target: "separacao", userId: s.userId, today: TODAY });
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM pedido_parcelas WHERE pedido_id = ?", id).n, 3);
});

test("aprovação pelo link público não gera parcelas; a conversão pelo vendedor gera", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const id = await quote(db, s, { quantity: 1, extras: { paymentTerms: "30_60" } });
  run(db, "UPDATE orders SET share_token = 'abcdef0123456789abcdef0123456789', share_expires_at = datetime('now', '+1 day') WHERE id = ?", id);
  const approved = await approvePublicQuoteCore(db, "abcdef0123456789abcdef0123456789", { approvedBy: "Maria" });
  assert.equal(approved.ok, true);
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM pedido_parcelas").n, 0);
  assert.equal((await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: id })).ok, true);
  const parcelas = rows(db, "SELECT valor_cents FROM pedido_parcelas WHERE pedido_id = ? AND company_id = ?", id, s.companyId);
  assert.deepEqual(parcelas.map((p) => p.valor_cents), [500, 500]);
});

test("editar pedido aprovado refaz as parcelas; com parcela paga, o recebido é mantido", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const id = await quote(db, s, { quantity: 1, extras: { paymentTerms: "30_DIAS" } });
  await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: id, today: TODAY });
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM pedido_parcelas WHERE pedido_id = ?", id).n, 1);

  const edited = await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: id,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 2 }],
    extras: { paymentTerms: "30_60_90" },
    today: TODAY,
  });
  assert.equal(edited.ok, true, edited.error);
  const after = rows(db, "SELECT valor_cents FROM pedido_parcelas WHERE pedido_id = ? ORDER BY numero_parcela", id);
  assert.deepEqual(after.map((p) => p.valor_cents), [666, 666, 668]);

  // Editar dias depois mantém a data-base da confirmação (não a da edição).
  run(db, "UPDATE pedido_parcelas SET created_at = '2026-12-01 15:00:00' WHERE pedido_id = ?", id);
  await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: id,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 2 }],
    extras: { paymentTerms: "30_60" },
    today: TODAY,
  });
  assert.deepEqual(
    rows(db, "SELECT vencimento FROM pedido_parcelas WHERE pedido_id = ? ORDER BY numero_parcela", id).map((p) => p.vencimento),
    ["2026-12-31", "2027-01-30"],
  );

  const first = one(db, "SELECT id FROM pedido_parcelas WHERE pedido_id = ? AND numero_parcela = 1", id);
  assert.deepEqual(await markInstallmentPaid(db, { companyId: s.companyId, parcelaId: first.id }), { ok: true });
  const kept = await updateOrderCore(db, {
    companyId: s.companyId,
    orderId: id,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 5 }],
    today: TODAY,
  });
  assert.equal(kept.ok, true);
  assert.equal(kept.installmentsKept, true);
  assert.equal(one(db, "SELECT SUM(valor_cents) AS t FROM pedido_parcelas WHERE pedido_id = ?", id).t, 2000);
  // Editar sem os campos de pagamento mantém a condição gravada.
  assert.equal(one(db, "SELECT payment_terms FROM orders WHERE id = ?", id).payment_terms, "30_60");
});

test("condição inválida é recusada ao salvar", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const result = await createOrderCore(db, {
    companyId: s.companyId,
    clientId: s.clientId,
    items: [{ productId: s.productId, quantity: 1 }],
    extras: { paymentTerms: "120_DIAS" },
    today: TODAY,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /Condição de pagamento/);
});

test("marcar como pago: 1 clique, idempotente e isolado por empresa", async () => {
  const db = await freshDb();
  const a = seedCompany(db, { email: "a@rec.com.br" });
  const b = seedCompany(db, { email: "b@rec.com.br" });
  const id = await quote(db, a, { extras: { paymentTerms: "A_VISTA_PIX" } });
  await convertQuoteToOrderCore(db, { companyId: a.companyId, orderId: id, today: TODAY });
  const parcela = one(db, "SELECT id FROM pedido_parcelas WHERE pedido_id = ?", id);

  assert.deepEqual(await markInstallmentPaid(db, { companyId: b.companyId, parcelaId: parcela.id }), {
    ok: false,
    reason: "not_found",
  });
  assert.equal(one(db, "SELECT status FROM pedido_parcelas WHERE id = ?", parcela.id).status, "pendente");

  assert.deepEqual(await markInstallmentPaid(db, { companyId: a.companyId, parcelaId: parcela.id }), { ok: true });
  const paid = one(db, "SELECT status, paid_at FROM pedido_parcelas WHERE id = ?", parcela.id);
  assert.equal(paid.status, "pago");
  assert.ok(paid.paid_at);
  assert.deepEqual(await markInstallmentPaid(db, { companyId: a.companyId, parcelaId: parcela.id }), {
    ok: true,
    already: true,
  });
});

test("recebíveis: filtros Pendentes, Vencendo hoje, Atrasadas e Pagas; cancelamento tira as em aberto", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const other = seedCompany(db, { email: "outra@rec.com.br" });
  const id = await quote(db, s, { quantity: 3, extras: { paymentTerms: "30_60_90" } });
  await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: id, today: "2026-10-22" });
  // Vencimentos: 2026-11-21 (atrasada), 2026-12-21 (hoje), 2027-01-20 (a vencer).
  const pix = await quote(db, s, { extras: { paymentTerms: "A_VISTA_PIX" } });
  await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: pix, today: TODAY });
  const pixParcela = one(db, "SELECT id FROM pedido_parcelas WHERE pedido_id = ?", pix);
  await markInstallmentPaid(db, { companyId: s.companyId, parcelaId: pixParcela.id });
  // Outra empresa não aparece.
  const foreign = await quote(db, other, { extras: { paymentTerms: "30_DIAS" } });
  await convertQuoteToOrderCore(db, { companyId: other.companyId, orderId: foreign, today: "2026-01-01" });

  const pend = await listReceivables(db, { companyId: s.companyId, filter: "pendentes", today: TODAY });
  assert.deepEqual(pend.rows.map((r) => r.vencimento), ["2026-11-21", "2026-12-21", "2027-01-20"]);
  assert.deepEqual(pend.summary, {
    pendentes: { count: 3, cents: 3000 },
    hoje: { count: 1, cents: 1000 },
    atrasadas: { count: 1, cents: 1000 },
    pagas: { count: 1, cents: 1000 },
  });
  // A atrasada ficou gravada como "atrasado".
  assert.equal(one(db, "SELECT status FROM pedido_parcelas WHERE vencimento = '2026-11-21'").status, "atrasado");
  assert.deepEqual((await listReceivables(db, { companyId: s.companyId, filter: "hoje", today: TODAY })).rows.map((r) => r.numero_parcela), [2]);
  assert.deepEqual((await listReceivables(db, { companyId: s.companyId, filter: "atrasadas", today: TODAY })).rows.map((r) => r.numero_parcela), [1]);
  const pagas = await listReceivables(db, { companyId: s.companyId, filter: "pagas", today: TODAY });
  assert.deepEqual(pagas.rows.map((r) => r.pedido_id), [pix]);
  assert.equal(pagas.rows[0].total_parcelas, 1);

  // Pagar a atrasada e cancelar o pedido: as 2 em aberto somem, a paga fica.
  const late = one(db, "SELECT id FROM pedido_parcelas WHERE pedido_id = ? AND numero_parcela = 1", id);
  await markInstallmentPaid(db, { companyId: s.companyId, parcelaId: late.id });
  const cancelled = await changeOrderStatusCore(db, { companyId: s.companyId, orderId: id, target: "cancelado", today: TODAY });
  assert.equal(cancelled.ok, true);
  assert.deepEqual(
    rows(db, "SELECT numero_parcela, status FROM pedido_parcelas WHERE pedido_id = ?", id).map((r) => ({ ...r })),
    [{ numero_parcela: 1, status: "pago" }],
  );
  const afterCancel = await listReceivables(db, { companyId: s.companyId, filter: "pendentes", today: TODAY });
  assert.equal(afterCancel.rows.length, 0);
  assert.equal(afterCancel.summary.pagas.count, 2);

  const own = await loadOrderInstallments(db, { companyId: other.companyId, orderId: id });
  assert.deepEqual(own, []);
});

test("comissão por vendedor: só pedidos confirmados, sem frete/serviços, agrupando o nome", async () => {
  const db = await freshDb();
  const s = seedCompany(db, { price: 10000 });
  const a1 = await quote(db, s, { extras: { vendedorNome: "Ana", comissaoPct: 5, freteCents: 2000 } });
  const a2 = await quote(db, s, { quantity: 2, extras: { vendedorNome: "ana", comissaoPct: 2.5 } });
  const b1 = await quote(db, s, { extras: { vendedorNome: "Bruno", comissaoPct: 3 } });
  await quote(db, s, { extras: { vendedorNome: "Carla", comissaoPct: 10 } }); // só orçamento
  const cancelled = await quote(db, s, { extras: { vendedorNome: "Bruno", comissaoPct: 3 } });
  for (const id of [a1, a2, b1, cancelled]) {
    await convertQuoteToOrderCore(db, { companyId: s.companyId, orderId: id, today: TODAY });
  }
  await changeOrderStatusCore(db, { companyId: s.companyId, orderId: cancelled, target: "cancelado", today: TODAY });

  const summary = await commissionByVendor(db, { companyId: s.companyId });
  assert.deepEqual(summary, [
    { vendedor: "Ana", pedidos: 2, baseCents: 30000, comissaoCents: 1000 },
    { vendedor: "Bruno", pedidos: 1, baseCents: 10000, comissaoCents: 300 },
  ]);
  // Período: pedidos antigos ficam fora.
  run(db, "UPDATE orders SET created_at = datetime('now', '-40 days') WHERE id = ?", b1);
  const recent = await commissionByVendor(db, { companyId: s.companyId, sinceModifier: "-30 days" });
  assert.deepEqual(recent.map((r) => r.vendedor), ["Ana"]);
});

test("PDF comercial: condição em todas as opções; QR Pix só em À vista Pix ou sem condição", async () => {
  const company = { name: "Loja", pix_enabled: 1, pix_key: "financeiro@loja.com.br", pix_city: "Cuiaba" };
  const expected = {
    A_VISTA_PIX: true,
    "": true,
    null: true,
    "30_DIAS": false,
    "30_60": false,
    "30_60_90": false,
    FIADO: false,
  };
  for (const [key, showsPix] of Object.entries(expected)) {
    const terms = key === "null" ? null : key;
    assert.equal(allowsPixQr(terms), showsPix, `allowsPixQr(${key})`);
    const { pageCount, pixShown } = await buildCommercialPdf({
      modelo: "pedido",
      order: {
        number: 7,
        status: "aprovado",
        created_at: "2026-12-21 13:00:00",
        client_name: "Cliente",
        total_cents: 10000,
        payment_terms: terms,
      },
      items: [{ description: "Item", unit: "un", quantity: 1, unit_price_cents: 10000 }],
      company,
    });
    assert.equal(pageCount, 1, `páginas (${key})`);
    assert.equal(pixShown, showsPix, `QR Pix (${key})`);
  }
  // Sem Pix configurado na empresa, nenhuma condição mostra o QR.
  const { pixShown } = await buildCommercialPdf({
    modelo: "pedido",
    order: { number: 8, status: "aprovado", created_at: "2026-12-21 13:00:00", client_name: "C", total_cents: 500, payment_terms: "A_VISTA_PIX" },
    items: [{ description: "Item", unit: "un", quantity: 1, unit_price_cents: 500 }],
    company: { name: "Loja" },
  });
  assert.equal(pixShown, false);
});
