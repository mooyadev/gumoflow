// Onda 1 (v1.9.0): estoque aplicado uma única vez, concorrência nas mudanças de
// status e na edição, link público revogável, exclusão de login com confirmação,
// lista de pedidos paginada + CSV, tema pessoal, cota de IA por empresa e
// POST /api/internal/provision-tenant. SQLite real (node:sqlite) no formato do D1.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema } from "../lib/db.js";
import {
  canEditOrder,
  canTransition,
  changeOrderStatusCore,
  createOrderCore,
  loadCompanyProducts,
  updateOrderCore,
} from "../lib/order-workflow.js";
import {
  approvePublicQuoteCore,
  findPublicOrder,
  regenerateShareToken,
  revokeShareToken,
  SHARE_LINK_TTL_DAYS,
} from "../lib/share-link.js";
import {
  buildOrderListSearch,
  buildOrdersCsv,
  loadOrdersForExport,
  loadOrdersPage,
  parseOrderListParams,
} from "../lib/orders-list.js";
import { anonymizedAiEmail, deleteLoginCore } from "../lib/user-deletion.js";
import { handleProvisionTenant, resolveProvisionToken } from "../lib/provision-tenant.js";
import {
  normalizeUserThemePref,
  resolveEffectiveThemeMode,
  resolveThemeColor,
  THEME_COLOR_BY_MODE,
} from "../lib/themes.js";
import { countMonthlyAiUsage, recordAiUsage, resolveAiQuota, runFlowGumoIAChat } from "../lib/gumo-ia.js";

// ---------------------------------------------------------------------------
// Adaptador D1 → node:sqlite (prepare/bind/first/all/run, exec por linha, batch atômico)
// ---------------------------------------------------------------------------
// Chaves estrangeiras ligadas, como no D1.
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


async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

function one(db, sql, ...params) {
  return db.sqlite.prepare(sql).get(...params);
}

function exec(db, sql, ...params) {
  return db.sqlite.prepare(sql).run(...params);
}

/** Empresa com dono, um cliente e dois produtos (estoque 10 e 5). */
async function seedCompany(db, { email = "dono@loja.com.br", name = "Loja Teste" } = {}) {
  const user = exec(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'hash')", email);
  const userId = Number(user.lastInsertRowid);
  const company = exec(db, "INSERT INTO companies (user_id, name) VALUES (?, ?)", userId, name);
  const companyId = Number(company.lastInsertRowid);
  const client = exec(db, "INSERT INTO clients (company_id, name, phone) VALUES (?, 'Mercado Bom Preço', '65999990000')", companyId);
  const p1 = exec(
    db,
    "INSERT INTO products (company_id, name, code, price_cents, stock) VALUES (?, 'Arroz 5kg', 'ARZ', 2500, 10)",
    companyId,
  );
  const p2 = exec(
    db,
    "INSERT INTO products (company_id, name, code, price_cents, stock) VALUES (?, 'Feijão 1kg', 'FEJ', 900, 5)",
    companyId,
  );
  return {
    userId,
    companyId,
    clientId: Number(client.lastInsertRowid),
    p1: Number(p1.lastInsertRowid),
    p2: Number(p2.lastInsertRowid),
  };
}

function stockOf(db, productId) {
  return Number(one(db, "SELECT stock FROM products WHERE id = ?", productId).stock);
}

async function newOrder(db, seed, items) {
  const created = await createOrderCore(db, {
    companyId: seed.companyId,
    userId: seed.userId,
    clientId: seed.clientId,
    items,
  });
  assert.equal(created.ok, true, created.error);
  return created.id;
}

async function moveTo(db, seed, orderId, target) {
  return changeOrderStatusCore(db, { companyId: seed.companyId, orderId, target, userId: seed.userId });
}

// ---------------------------------------------------------------------------
// Transições
// ---------------------------------------------------------------------------
test("transições: só avança uma etapa e não cancela pedido entregue ou já cancelado", () => {
  assert.equal(canTransition("orcamento", "aprovado"), true);
  assert.equal(canTransition("aprovado", "separacao"), true);
  assert.equal(canTransition("orcamento", "separacao"), false);
  assert.equal(canTransition("separacao", "cancelado"), true);
  assert.equal(canTransition("entregue", "cancelado"), false);
  assert.equal(canTransition("cancelado", "cancelado"), false);
  assert.equal(canEditOrder("aprovado"), true);
  assert.equal(canEditOrder("separacao"), false);
  assert.equal(canEditOrder("entregue"), false);
});

// ---------------------------------------------------------------------------
// Estoque duplo
// ---------------------------------------------------------------------------
test("estoque: separação baixa uma vez e cancelamento devolve uma vez", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [
    { productId: seed.p1, quantity: 3 },
    { productId: seed.p2, quantity: 2 },
  ]);

  assert.equal((await moveTo(db, seed, orderId, "aprovado")).ok, true);
  assert.equal((await moveTo(db, seed, orderId, "separacao")).ok, true);
  assert.equal(stockOf(db, seed.p1), 7);
  assert.equal(stockOf(db, seed.p2), 3);

  // Repetir a separação (duplo clique, aba antiga) não baixa de novo.
  const again = await moveTo(db, seed, orderId, "separacao");
  assert.equal(again.ok, false);
  assert.equal(again.reason, "invalid_transition");
  assert.equal(stockOf(db, seed.p1), 7);

  assert.equal((await moveTo(db, seed, orderId, "cancelado")).ok, true);
  assert.equal(stockOf(db, seed.p1), 10);
  assert.equal(stockOf(db, seed.p2), 5);

  // Cancelar de novo não devolve outra vez.
  const twice = await moveTo(db, seed, orderId, "cancelado");
  assert.equal(twice.ok, false);
  assert.equal(twice.reason, "invalid_transition");
  assert.equal(stockOf(db, seed.p1), 10);
  assert.equal(stockOf(db, seed.p2), 5);

  const net = one(db, "SELECT COALESCE(SUM(delta), 0) AS n FROM stock_movements WHERE order_id = ?", orderId);
  assert.equal(Number(net.n), 0, "movimentos do pedido se anulam");
});

test("estoque: cancelar orçamento que nunca saiu do estoque não mexe no saldo", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 4 }]);
  assert.equal((await moveTo(db, seed, orderId, "cancelado")).ok, true);
  assert.equal(stockOf(db, seed.p1), 10);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM stock_movements").n), 0);
});

test("estoque: pedido entregue não pode ser cancelado", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  for (const step of ["aprovado", "separacao", "enviado", "entregue"]) {
    assert.equal((await moveTo(db, seed, orderId, step)).ok, true, step);
  }
  const result = await moveTo(db, seed, orderId, "cancelado");
  assert.equal(result.reason, "invalid_transition");
  assert.equal(stockOf(db, seed.p1), 9);
  assert.equal(one(db, "SELECT status FROM orders WHERE id = ?", orderId).status, "entregue");
});

test("estoque: linhas repetidas do mesmo produto somam na conferência e na baixa", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  // 3 + 3 = 6 > 5 em estoque: cada linha sozinha caberia, a soma não.
  const orderId = await newOrder(db, seed, [
    { productId: seed.p2, quantity: 3 },
    { productId: seed.p2, quantity: 3 },
  ]);
  await moveTo(db, seed, orderId, "aprovado");
  const blocked = await moveTo(db, seed, orderId, "separacao");
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "stock");
  assert.equal(stockOf(db, seed.p2), 5);
  assert.equal(one(db, "SELECT status FROM orders WHERE id = ?", orderId).status, "aprovado");

  exec(db, "UPDATE products SET stock = 6 WHERE id = ?", seed.p2);
  assert.equal((await moveTo(db, seed, orderId, "separacao")).ok, true);
  assert.equal(stockOf(db, seed.p2), 0);
  const moves = db.sqlite.prepare("SELECT delta FROM stock_movements WHERE order_id = ?").all(orderId);
  assert.deepEqual(moves.map((m) => Number(m.delta)), [-6], "um movimento agregado por produto");
});

// ---------------------------------------------------------------------------
// Concorrência
// ---------------------------------------------------------------------------
test("concorrência: duas separações ao mesmo tempo baixam o estoque uma vez", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 4 }]);
  await moveTo(db, seed, orderId, "aprovado");

  // As duas leem "aprovado" antes de qualquer gravação.
  const results = await Promise.all([
    moveTo(db, seed, orderId, "separacao"),
    moveTo(db, seed, orderId, "separacao"),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results.find((r) => !r.ok).reason, "conflict");
  assert.equal(stockOf(db, seed.p1), 6);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM stock_movements WHERE order_id = ?", orderId).n), 1);
});

test("concorrência: dois cancelamentos ao mesmo tempo devolvem o estoque uma vez", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 4 }]);
  await moveTo(db, seed, orderId, "aprovado");
  await moveTo(db, seed, orderId, "separacao");

  const results = await Promise.all([
    moveTo(db, seed, orderId, "cancelado"),
    moveTo(db, seed, orderId, "cancelado"),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(stockOf(db, seed.p1), 10);
});

test("concorrência: separação e cancelamento disputando o mesmo pedido mantêm o saldo coerente", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 4 }]);
  await moveTo(db, seed, orderId, "aprovado");

  await Promise.all([moveTo(db, seed, orderId, "separacao"), moveTo(db, seed, orderId, "cancelado")]);
  const status = one(db, "SELECT status FROM orders WHERE id = ?", orderId).status;
  const net = Number(one(db, "SELECT COALESCE(SUM(delta), 0) AS n FROM stock_movements WHERE order_id = ?", orderId).n);
  assert.equal(stockOf(db, seed.p1), 10 + net, "saldo do produto bate com os movimentos");
  if (status === "cancelado") assert.equal(net, 0);
  else assert.equal(status, "separacao");
});

test("concorrência: edição não grava por cima de pedido que foi para separação", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 2 }]);
  await moveTo(db, seed, orderId, "aprovado");

  // A edição lê "aprovado", mas a separação grava antes do batch da edição.
  const [edit, move] = await Promise.all([
    updateOrderCore(db, {
      companyId: seed.companyId,
      orderId,
      clientId: seed.clientId,
      items: [{ productId: seed.p1, quantity: 9 }],
    }),
    moveTo(db, seed, orderId, "separacao"),
  ]);
  assert.equal(move.ok, true);
  assert.equal(edit.ok, false);
  assert.equal(edit.reason, "conflict");
  const items = db.sqlite.prepare("SELECT quantity FROM order_items WHERE order_id = ?").all(orderId);
  assert.deepEqual(items.map((i) => Number(i.quantity)), [2], "itens separados ficam intactos");
  assert.equal(stockOf(db, seed.p1), 8);
});

test("edição: bloqueada depois da separação e permitida em orçamento/aprovado", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 2 }]);

  const ok = await updateOrderCore(db, {
    companyId: seed.companyId,
    orderId,
    clientId: seed.clientId,
    items: [{ productId: seed.p1, quantity: 1 }, { productId: seed.p2, quantity: 2 }],
  });
  assert.equal(ok.ok, true, ok.error);
  assert.equal(Number(one(db, "SELECT total_cents AS t FROM orders WHERE id = ?", orderId).t), 2500 + 1800);

  await moveTo(db, seed, orderId, "aprovado");
  await moveTo(db, seed, orderId, "separacao");
  const blocked = await updateOrderCore(db, {
    companyId: seed.companyId,
    orderId,
    clientId: seed.clientId,
    items: [{ productId: seed.p1, quantity: 5 }],
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "status");
});

test("N+1: produtos do pedido vêm em uma consulta IN e só da empresa", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const other = await seedCompany(db, { email: "outro@loja.com.br", name: "Outra" });
  let queries = 0;
  const counting = { ...db, prepare: (sql) => (queries++, db.prepare(sql)) };
  const map = await loadCompanyProducts(counting, seed.companyId, [seed.p1, seed.p2, seed.p1, other.p1, "x"]);
  assert.equal(queries, 1);
  assert.deepEqual([...map.keys()].sort(), [seed.p1, seed.p2].sort());
});

// ---------------------------------------------------------------------------
// Link público
// ---------------------------------------------------------------------------
test("link público: revogar derruba página e aprovação; gerar novo invalida o anterior", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);

  const first = await regenerateShareToken(db, { companyId: seed.companyId, orderId, onlyIfMissing: true });
  assert.equal(first.ok, true);
  const same = await regenerateShareToken(db, { companyId: seed.companyId, orderId, onlyIfMissing: true });
  assert.equal(same.token, first.token, "criar link mantém o atual");
  assert.equal((await findPublicOrder(db, first.token)).id, orderId);

  const fresh = await regenerateShareToken(db, { companyId: seed.companyId, orderId });
  assert.notEqual(fresh.token, first.token);
  assert.equal(await findPublicOrder(db, first.token), null, "link antigo para de abrir");
  assert.equal((await approvePublicQuoteCore(db, first.token)).ok, false, "link antigo não aprova");

  assert.equal((await revokeShareToken(db, { companyId: seed.companyId, orderId })).ok, true);
  assert.equal(await findPublicOrder(db, fresh.token), null);
  const approve = await approvePublicQuoteCore(db, fresh.token);
  assert.equal(approve.ok, false);
  assert.equal(approve.reason, "not_found");
  assert.equal(one(db, "SELECT status FROM orders WHERE id = ?", orderId).status, "orcamento");
});

test("link público: outra empresa não troca nem revoga o link", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const other = await seedCompany(db, { email: "outro@loja.com.br", name: "Outra" });
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  const link = await regenerateShareToken(db, { companyId: seed.companyId, orderId });

  assert.equal((await revokeShareToken(db, { companyId: other.companyId, orderId })).reason, "not_found");
  assert.equal((await regenerateShareToken(db, { companyId: other.companyId, orderId })).reason, "not_found");
  assert.ok(await findPublicOrder(db, link.token));
});

test("link público: empresa arquivada não abre nem aprova; token malformado é ignorado", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  const link = await regenerateShareToken(db, { companyId: seed.companyId, orderId });

  exec(db, "UPDATE companies SET archived_at = datetime('now') WHERE id = ?", seed.companyId);
  assert.equal(await findPublicOrder(db, link.token), null);
  assert.equal((await approvePublicQuoteCore(db, link.token)).ok, false);
  assert.equal(one(db, "SELECT status FROM orders WHERE id = ?", orderId).status, "orcamento");

  exec(db, "UPDATE companies SET archived_at = NULL WHERE id = ?", seed.companyId);
  const approved = await approvePublicQuoteCore(db, link.token, { approvedBy: "Maria" });
  assert.equal(approved.ok, true);
  // v1.19.0 (ADR-022): o aceite do cliente não converte o orçamento.
  const row = one(db, "SELECT status, client_approved_at FROM orders WHERE id = ?", orderId);
  assert.equal(row.status, "orcamento");
  assert.ok(row.client_approved_at);

  assert.equal(await findPublicOrder(db, "' OR 1=1 --"), null);
  assert.equal(await findPublicOrder(db, ""), null);
});

function daysUntil(db, isoSql) {
  return Number(one(db, "SELECT julianday(?) - julianday('now') AS d", isoSql).d);
}

test("link público: expira sozinho em 30 dias e o expirado não abre nem aprova", async () => {
  assert.equal(SHARE_LINK_TTL_DAYS, 30);
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);

  const link = await regenerateShareToken(db, { companyId: seed.companyId, orderId, onlyIfMissing: true });
  assert.equal(link.created, true);
  const days = daysUntil(db, link.expiresAt);
  assert.ok(days > 29.9 && days <= 30, `expira em ~30 dias (${days})`);
  assert.ok(await findPublicOrder(db, link.token));

  // O tempo passou: o mesmo endereço some e não aprova mais.
  exec(db, "UPDATE orders SET share_expires_at = datetime('now', '-1 minute') WHERE id = ?", orderId);
  assert.equal(await findPublicOrder(db, link.token), null);
  const approve = await approvePublicQuoteCore(db, link.token);
  assert.equal(approve.ok, false);
  assert.equal(approve.reason, "not_found");
  assert.equal(one(db, "SELECT status FROM orders WHERE id = ?", orderId).status, "orcamento");

  // "Criar link" com o link expirado gera outro, de novo com 30 dias.
  const renewed = await regenerateShareToken(db, { companyId: seed.companyId, orderId, onlyIfMissing: true });
  assert.equal(renewed.created, true);
  assert.notEqual(renewed.token, link.token);
  assert.ok(daysUntil(db, renewed.expiresAt) > 29.9);
  assert.equal(await findPublicOrder(db, link.token), null);
  assert.ok(await findPublicOrder(db, renewed.token));
  assert.equal((await approvePublicQuoteCore(db, renewed.token, { approvedBy: "Maria" })).ok, true);
});

test("link público: gerar novo renova os 30 dias; revogar apaga token e validade", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  await regenerateShareToken(db, { companyId: seed.companyId, orderId });
  exec(db, "UPDATE orders SET share_expires_at = datetime('now', '+2 days') WHERE id = ?", orderId);

  const kept = await regenerateShareToken(db, { companyId: seed.companyId, orderId, onlyIfMissing: true });
  assert.equal(kept.created, false, "link válido é mantido ao 'Criar link'");
  assert.ok(daysUntil(db, kept.expiresAt) < 3);

  const fresh = await regenerateShareToken(db, { companyId: seed.companyId, orderId });
  assert.ok(daysUntil(db, fresh.expiresAt) > 29.9, "Gerar novo link volta a valer 30 dias");

  const custom = await regenerateShareToken(db, { companyId: seed.companyId, orderId, ttlDays: 7 });
  const customDays = daysUntil(db, custom.expiresAt);
  assert.ok(customDays > 6.9 && customDays <= 7);

  await revokeShareToken(db, { companyId: seed.companyId, orderId });
  const row = one(db, "SELECT share_token, share_expires_at FROM orders WHERE id = ?", orderId);
  assert.equal(row.share_token, null);
  assert.equal(row.share_expires_at, null);
});

test("link público: link sem validade (anterior à v1.9.0) ganha 30 dias na migração", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const orderId = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  const legacy = "ab".repeat(18);
  exec(db, "UPDATE orders SET share_token = ?, share_expires_at = NULL WHERE id = ?", legacy, orderId);
  assert.equal(await findPublicOrder(db, legacy), null, "sem validade não abre");

  exec(db, "DELETE FROM app_meta WHERE key = 'share_link_expiry'");
  exec(db, "UPDATE app_meta SET value = '4' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  const expires = one(db, "SELECT share_expires_at FROM orders WHERE id = ?", orderId).share_expires_at;
  assert.ok(daysUntil(db, expires) > 29.9);
  assert.ok(await findPublicOrder(db, legacy));
});

test("lista de pedidos: link expirado não vai para o WhatsApp da lista", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const a = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  const b = await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  const linkA = await regenerateShareToken(db, { companyId: seed.companyId, orderId: a });
  await regenerateShareToken(db, { companyId: seed.companyId, orderId: b });
  exec(db, "UPDATE orders SET share_expires_at = datetime('now', '-1 day') WHERE id = ?", b);

  const { rows } = await loadOrdersPage(db, { companyId: seed.companyId });
  const byId = new Map(rows.map((r) => [Number(r.id), r.share_token]));
  assert.equal(byId.get(a), linkA.token);
  assert.equal(byId.get(b), null);
});

// ---------------------------------------------------------------------------
// Exclusão de login
// ---------------------------------------------------------------------------
test("excluir login: exige o e-mail digitado e trata os registros da Gumô IA", async () => {
  const db = await freshDb();
  const admin = exec(db, "INSERT INTO users (name, email, password_hash, is_owner) VALUES ('Admin', 'admin@gumo.com.br', 'h', 1)");
  const actor = { id: Number(admin.lastInsertRowid), isOwner: true };
  const target = await seedCompany(db, { email: "Vendas@Loja.com.br" });
  const shared = await seedCompany(db, { email: "parceiro@loja.com.br", name: "Parceira" });
  exec(db, "INSERT INTO company_users (company_id, user_id, role) VALUES (?, ?, 'vendedor')", shared.companyId, target.userId);
  await newOrder(db, target, [{ productId: target.p1, quantity: 1 }]);

  await recordAiUsage(db, { userEmail: "vendas@loja.com.br", companyId: target.companyId, monthKey: "2026-12" });
  await recordAiUsage(db, { userEmail: "vendas@loja.com.br", companyId: shared.companyId, monthKey: "2026-12" });

  const wrong = await deleteLoginCore(db, { actor, targetId: target.userId, confirmation: "outra@loja.com.br" });
  assert.equal(wrong.reason, "confirmacao");
  const empty = await deleteLoginCore(db, { actor, targetId: target.userId, confirmation: "" });
  assert.equal(empty.reason, "confirmacao");
  assert.ok(one(db, "SELECT id FROM users WHERE id = ?", target.userId), "nada é apagado sem confirmação");

  const notOwner = await deleteLoginCore(db, { actor: { id: 999, isOwner: false }, targetId: target.userId, confirmation: "vendas@loja.com.br" });
  assert.equal(notOwner.reason, "forbidden");

  const done = await deleteLoginCore(db, { actor, targetId: target.userId, confirmation: "  VENDAS@loja.com.br " });
  assert.equal(done.ok, true);
  assert.equal(one(db, "SELECT id FROM users WHERE id = ?", target.userId), undefined);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM orders WHERE company_id = ?", target.companyId).n), 0);

  const logs = db.sqlite.prepare("SELECT user_email, company_id FROM ai_usage_logs").all();
  assert.equal(logs.length, 1, "uso da empresa apagada some junto");
  assert.equal(Number(logs[0].company_id), shared.companyId, "uso na empresa compartilhada continua na cota");
  assert.equal(logs[0].user_email, anonymizedAiEmail(target.userId));
  assert.ok(one(db, "SELECT id FROM companies WHERE id = ?", shared.companyId), "empresa compartilhada fica");
});

// ---------------------------------------------------------------------------
// Lista de pedidos: paginação, busca na URL e CSV
// ---------------------------------------------------------------------------
test("lista de pedidos: filtros vêm da URL, paginação e busca no servidor", async () => {
  assert.deepEqual(parseOrderListParams(new URLSearchParams("status=aprovado&q=%20Mercado%20&pagina=2")), {
    status: "aprovado",
    q: "Mercado",
    page: 2,
  });
  assert.deepEqual(parseOrderListParams({ status: "xyz", pagina: "-3" }), { status: "todos", q: "", page: 1 });
  assert.equal(buildOrderListSearch({ status: "todos", q: "", page: 1 }), "");
  assert.equal(buildOrderListSearch({ status: "aprovado", q: "bom preço", page: 3 }), "?status=aprovado&q=bom+pre%C3%A7o&pagina=3");

  const db = await freshDb();
  const seed = await seedCompany(db);
  const other = exec(db, "INSERT INTO clients (company_id, name) VALUES (?, 'Padaria 100%')", seed.companyId);
  for (let i = 0; i < 5; i += 1) await newOrder(db, seed, [{ productId: seed.p1, quantity: 1 }]);
  await createOrderCore(db, {
    companyId: seed.companyId,
    userId: seed.userId,
    clientId: Number(other.lastInsertRowid),
    items: [{ productId: seed.p2, quantity: 1 }],
  });
  const firstId = Number(one(db, "SELECT MIN(id) AS id FROM orders").id);
  await moveTo(db, seed, firstId, "aprovado");

  const page1 = await loadOrdersPage(db, { companyId: seed.companyId, pageSize: 4 });
  assert.equal(page1.total, 6);
  assert.equal(page1.pageCount, 2);
  assert.equal(page1.rows.length, 4);
  assert.equal(page1.counts.todos, 6);
  assert.equal(page1.counts.aprovado, 1);
  assert.equal(page1.kpis.aprCount, 1);

  const page9 = await loadOrdersPage(db, { companyId: seed.companyId, page: 9, pageSize: 4 });
  assert.equal(page9.page, 2, "página fora do fim volta para a última");
  assert.equal(page9.rows.length, 2);

  const byStatus = await loadOrdersPage(db, { companyId: seed.companyId, status: "aprovado" });
  assert.equal(byStatus.total, 1);
  assert.equal(byStatus.counts.todos, 6, "pílulas contam a busca sem o filtro de status");

  const byName = await loadOrdersPage(db, { companyId: seed.companyId, q: "100%" });
  assert.equal(byName.total, 1, "% na busca é literal");
  const byNumber = await loadOrdersPage(db, { companyId: seed.companyId, q: "#1" });
  assert.equal(byNumber.total, 1);

  const otherCompany = await seedCompany(db, { email: "x@y.com.br", name: "Outra" });
  assert.equal((await loadOrdersPage(db, { companyId: otherCompany.companyId })).total, 0);
});

test("lista de pedidos: CSV exporta os filtrados, com BOM e sem fórmula", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  exec(db, "UPDATE clients SET name = '=HYPERLINK(\"x\")' WHERE id = ?", seed.clientId);
  const a = await newOrder(db, seed, [{ productId: seed.p1, quantity: 2 }]);
  await newOrder(db, seed, [{ productId: seed.p2, quantity: 1 }]);
  await moveTo(db, seed, a, "aprovado");

  const rows = await loadOrdersForExport(db, { companyId: seed.companyId, status: "aprovado" });
  assert.equal(rows.length, 1);
  const csv = buildOrdersCsv(rows);
  assert.ok(csv.startsWith("\uFEFF"));
  const lines = csv.slice(1).trimEnd().split("\r\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^"?Número"?;"?Data"?;"?Cliente/);
  assert.match(lines[1], /Aprovado/);
  assert.match(lines[1], /50,00/);
  assert.doesNotMatch(lines[1], /;"?=HYPERLINK/, "célula começando com = é neutralizada");
});

// ---------------------------------------------------------------------------
// Tema pessoal
// ---------------------------------------------------------------------------
test("tema pessoal: preferência do usuário vence a da empresa e Automático segue o aparelho", () => {
  assert.equal(normalizeUserThemePref("DARK"), "dark");
  assert.equal(normalizeUserThemePref("roxo"), "");
  assert.equal(resolveEffectiveThemeMode({ userPref: "", companyMode: "dark" }), "dark");
  assert.equal(resolveEffectiveThemeMode({ userPref: "light", companyMode: "dark" }), "light");
  assert.equal(resolveEffectiveThemeMode({ userPref: "system", companyMode: "light", schemeHint: "dark" }), "dark");
  assert.equal(resolveEffectiveThemeMode({ userPref: "system", companyMode: "dark" }), "dark");
  assert.equal(resolveThemeColor({ userPref: "dark", effectiveMode: "dark" }), THEME_COLOR_BY_MODE.dark);
  const auto = resolveThemeColor({ userPref: "system", effectiveMode: "light" });
  assert.ok(Array.isArray(auto) && auto.length === 2);
  assert.match(auto[1].media, /dark/);
});

// ---------------------------------------------------------------------------
// Gumô IA: e-mail minúsculo e cota por empresa
// ---------------------------------------------------------------------------
test("Gumô IA: uso gravado em minúsculas e cota da empresa bloqueia com 429", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  await recordAiUsage(db, { userEmail: "Dono@Loja.COM.br", companyId: seed.companyId, monthKey: "2026-12" });
  assert.equal(one(db, "SELECT user_email FROM ai_usage_logs").user_email, "dono@loja.com.br");
  assert.equal(await countMonthlyAiUsage(db, "DONO@loja.com.br", "2026-12"), 1);

  exec(db, "UPDATE companies SET ai_monthly_limit = 1 WHERE id = ?", seed.companyId);
  let called = false;
  const result = await runFlowGumoIAChat({
    message: "Quantos pedidos hoje?",
    db,
    companyId: seed.companyId,
    userEmail: "outro@loja.com.br",
    env: { GEMINI_API_KEY: "teste", GUMO_IA_ENABLED: "true" },
    fetchImpl: async () => {
      called = true;
      throw new Error("não deveria chamar a IA");
    },
    now: new Date("2026-12-18T12:00:00Z"),
  });
  assert.equal(result.statusCode, 429);
  assert.equal(result.companyMonthlyLimit, 1);
  assert.equal(called, false);
});

test("Gumô IA: cota por empresa usa ai_monthly_limit e cai para GUMO_IA_MONTHLY_LIMIT", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const other = await seedCompany(db, { email: "b@outra.com.br", name: "Outra" });
  const month = "2026-12";
  for (const email of ["dono@loja.com.br", "vendedor@loja.com.br", "vendedor@loja.com.br"]) {
    await recordAiUsage(db, { userEmail: email, companyId: seed.companyId, monthKey: month });
  }
  await recordAiUsage(db, { userEmail: "b@outra.com.br", companyId: other.companyId, monthKey: month });

  // Sem cota própria: GUMO_IA_MONTHLY_LIMIT, somando todos os logins da empresa.
  const fallback = await resolveAiQuota(db, { companyId: seed.companyId, userEmail: "dono@loja.com.br", monthKey: month, defaultLimit: 3 });
  assert.deepEqual(
    { scope: fallback.scope, limit: fallback.limit, used: fallback.used, userUsed: fallback.userUsed, source: fallback.companyLimitSource },
    { scope: "company", limit: 3, used: 3, userUsed: 1, source: "default" },
  );

  // Cota própria gravada pelo provisionamento.
  exec(db, "UPDATE companies SET ai_monthly_limit = 50 WHERE id = ?", seed.companyId);
  const own = await resolveAiQuota(db, { companyId: seed.companyId, userEmail: "dono@loja.com.br", monthKey: month, defaultLimit: 3 });
  assert.equal(own.limit, 50);
  assert.equal(own.companyLimitSource, "company");

  // Sem empresa ativa: cota por login.
  const noCompany = await resolveAiQuota(db, { userEmail: "vendedor@loja.com.br", monthKey: month, defaultLimit: 3 });
  assert.equal(noCompany.scope, "user");
  assert.equal(noCompany.used, 2);

  // A outra empresa não é afetada pelo uso desta.
  const otherQuota = await resolveAiQuota(db, { companyId: other.companyId, userEmail: "b@outra.com.br", monthKey: month, defaultLimit: 3 });
  assert.equal(otherQuota.used, 1);
});

test("Gumô IA: fallback de GUMO_IA_MONTHLY_LIMIT bloqueia a empresa inteira (429) e o drawer recebe a cota da empresa", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  const now = new Date("2026-12-18T12:00:00Z");
  await recordAiUsage(db, { userEmail: "dono@loja.com.br", companyId: seed.companyId, monthKey: "2026-12" });
  await recordAiUsage(db, { userEmail: "vendedor@loja.com.br", companyId: seed.companyId, monthKey: "2026-12" });

  const env = { GEMINI_API_KEY: "teste", GUMO_IA_ENABLED: "true", GUMO_IA_MONTHLY_LIMIT: "2" };
  let called = false;
  const blocked = await runFlowGumoIAChat({
    message: "Resumo do dia",
    db,
    companyId: seed.companyId,
    userEmail: "novo@loja.com.br",
    env,
    fetchImpl: async () => {
      called = true;
      throw new Error("não deveria chamar a IA");
    },
    now,
  });
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.quotaScope, "company");
  assert.equal(blocked.usedThisMonth, 2);
  assert.equal(blocked.monthlyLimit, 2);
  assert.match(blocked.error, /Sua empresa atingiu/);
  assert.equal(called, false);

  // Cota própria maior libera a empresa: a resposta conta o uso da empresa.
  exec(db, "UPDATE companies SET ai_monthly_limit = 10 WHERE id = ?", seed.companyId);
  const ok = await runFlowGumoIAChat({
    message: "Resumo do dia",
    db,
    companyId: seed.companyId,
    userEmail: "novo@loja.com.br",
    env,
    fetchImpl: async () =>
      new Response(JSON.stringify({ outputs: [{ type: "text", text: "Tudo certo." }] }), { status: 200 }),
    sleepImpl: async () => {},
    now,
  });
  assert.equal(ok.statusCode, 200, ok.error);
  assert.equal(ok.monthlyLimit, 10);
  assert.equal(ok.usedThisMonth, 3);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM ai_usage_logs WHERE company_id = ?", seed.companyId).n), 3);
});

test("migração v5: normaliza e-mails antigos da IA e liga à empresa do login", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db);
  exec(db, "INSERT INTO ai_usage_logs (id, user_email, month_key, model) VALUES ('old-1', ' Dono@Loja.com.br', '2026-11', 'm')");
  exec(db, "DELETE FROM app_meta WHERE key = 'ai_usage_lowercase'");
  exec(db, "UPDATE app_meta SET value = '4' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  const row = one(db, "SELECT user_email, company_id FROM ai_usage_logs WHERE id = 'old-1'");
  assert.equal(row.user_email, "dono@loja.com.br");
  assert.equal(Number(row.company_id), seed.companyId);
});

// ---------------------------------------------------------------------------
// POST /api/internal/provision-tenant
// ---------------------------------------------------------------------------
const TOKEN = "nucleo-sync-token-de-teste-0123456789";

function provisionRequest(body, token = TOKEN) {
  const headers = new Headers({ "content-type": "application/json" });
  if (token) headers.set("authorization", `Bearer ${token}`);
  return new Request("https://flow.gumovibetech.com.br/api/internal/provision-tenant", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function fakeResend() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: `email-${calls.length}` }), { status: 200 });
  };
  return { calls, fetchImpl };
}

const ENV = { NUCLEO_SYNC_TOKEN: TOKEN, RESEND_API_KEY: "re_test" };

test("provision-tenant: token ausente, inválido e corpo inválido", async () => {
  const db = await freshDb();
  const noToken = await handleProvisionTenant(provisionRequest({}), { db, env: {} });
  assert.equal(noToken.status, 503);

  const bad = await handleProvisionTenant(provisionRequest({}, "errado"), { db, env: ENV });
  assert.equal(bad.status, 401);
  const missing = await handleProvisionTenant(provisionRequest({}, null), { db, env: ENV });
  assert.equal(missing.status, 401);

  const noDb = await handleProvisionTenant(provisionRequest({}), { db: null, env: ENV });
  assert.equal(noDb.status, 503);

  assert.equal((await handleProvisionTenant(provisionRequest("{oops"), { db, env: ENV })).status, 400);
  assert.equal((await handleProvisionTenant(provisionRequest({ ownerEmail: "a@b.com.br" }), { db, env: ENV })).status, 400);
  assert.equal((await handleProvisionTenant(provisionRequest({ tenantName: "X", ownerEmail: "nao-email" }), { db, env: ENV })).status, 400);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM companies").n), 0);
});

test("provision-tenant: FLOW_PROVISION_TOKEN tem prioridade sobre NUCLEO_SYNC_TOKEN", async () => {
  assert.equal(resolveProvisionToken({ NUCLEO_SYNC_TOKEN: "a", FLOW_PROVISION_TOKEN: "b" }), "b");
  assert.equal(resolveProvisionToken({ NUCLEO_SYNC_TOKEN: "a" }), "a");
  const db = await freshDb();
  const env = { NUCLEO_SYNC_TOKEN: TOKEN, FLOW_PROVISION_TOKEN: "token-proprio-do-flow-123456" };
  const body = { tenantName: "Loja Nova", ownerEmail: "nova@loja.com.br", sendInviteEmail: false };
  assert.equal((await handleProvisionTenant(provisionRequest(body), { db, env })).status, 401);
  assert.equal(
    (await handleProvisionTenant(provisionRequest(body, "token-proprio-do-flow-123456"), { db, env })).status,
    201,
  );
});

test("provision-tenant: cria empresa + dono sem senha, envia convite e é idempotente", async () => {
  const db = await freshDb();
  const resend = fakeResend();
  const body = {
    tenantName: "Distribuidora Boa Safra",
    ownerEmail: "Compras@BoaSafra.com.br",
    ownerName: "Marina",
    cnpj: "12.345.678/0001-90",
    messagesLimit: 500,
  };

  const created = await handleProvisionTenant(provisionRequest(body), { db, env: ENV, fetchImpl: resend.fetchImpl });
  assert.equal(created.status, 201);
  assert.equal(created.body.ok, true);
  assert.equal(created.body.product, "gumoflow");
  assert.equal(created.body.alreadyExisted, false);
  assert.equal(created.body.inviteEmailSent, true);
  assert.equal(created.body.ownerEmail, "compras@boasafra.com.br");
  assert.equal(created.body.messagesLimit, 500);

  const company = one(db, "SELECT * FROM companies WHERE id = ?", created.body.companyId);
  assert.equal(created.body.tenantId, String(company.id), "devolve o company_id real");
  assert.equal(company.name, "Distribuidora Boa Safra");
  assert.equal(company.cnpj, "12345678000190");
  assert.equal(Number(company.ai_monthly_limit), 500);
  const owner = one(db, "SELECT * FROM users WHERE id = ?", company.user_id);
  assert.equal(owner.email, "compras@boasafra.com.br");
  assert.equal(owner.password_hash, "", "sem senha: o dono define pelo convite");
  assert.equal(resend.calls.length, 1);
  assert.deepEqual(resend.calls[0].body.to, ["compras@boasafra.com.br"]);
  assert.match(resend.calls[0].body.html, /redefinir-senha\?token=/);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM password_reset_tokens WHERE purpose = 'invite'").n), 1);

  // Repetir (retry do Núcleo) não duplica nada nem reenvia o convite pendente.
  const again = await handleProvisionTenant(provisionRequest(body), { db, env: ENV, fetchImpl: resend.fetchImpl });
  assert.equal(again.status, 200);
  assert.equal(again.body.alreadyExisted, true);
  assert.equal(again.body.companyId, created.body.companyId);
  assert.equal(again.body.inviteEmailSent, false);
  // v1.11.0: provisionamento repetido nunca manda e-mail.
  assert.equal(again.body.inviteSkippedReason, "already_provisioned");
  assert.equal(resend.calls.length, 1);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM companies").n), 1);
  assert.equal(Number(one(db, "SELECT COUNT(*) AS n FROM users").n), 1);
});

test("provision-tenant: login existente com senha não é alterado; mesmo nome é idempotente e nome novo cria outra empresa", async () => {
  const db = await freshDb();
  const seed = await seedCompany(db, { email: "dono@loja.com.br" });
  const resend = fakeResend();

  // Mesmo e-mail + mesmo nome (sem CNPJ): a empresa existente, sem e-mail.
  const same = await handleProvisionTenant(
    provisionRequest({ tenantName: "  loja   TESTE ", ownerEmail: "DONO@loja.com.br" }),
    { db, env: ENV, fetchImpl: resend.fetchImpl },
  );
  assert.equal(same.status, 200);
  assert.equal(same.body.companyId, seed.companyId);
  assert.equal(same.body.tenantName, "Loja Teste");
  assert.equal(same.body.inviteSkippedReason, "already_provisioned");
  assert.equal(resend.calls.length, 0);

  // v1.11.0: nome diferente cria outra empresa no mesmo login (antes devolvia a 1ª).
  const other = await handleProvisionTenant(
    provisionRequest({ tenantName: "Outro Nome", ownerEmail: "DONO@loja.com.br" }),
    { db, env: ENV, fetchImpl: resend.fetchImpl },
  );
  assert.equal(other.status, 201);
  assert.notEqual(other.body.companyId, seed.companyId);
  assert.equal(other.body.ownerExisted, true);
  assert.equal(other.body.companyAccessEmailSent, true, "aviso de nova empresa, sem convite de senha");
  assert.equal(other.body.inviteEmailSent, false);
  assert.equal(resend.calls.length, 1);
  assert.match(resend.calls[0].body.subject, /Nova empresa liberada/);
  assert.equal(one(db, "SELECT password_hash FROM users WHERE id = ?", seed.userId).password_hash, "hash");
});

test("provision-tenant: mesmo CNPJ com outro e-mail entra na empresa existente", async () => {
  const db = await freshDb();
  const env = { NUCLEO_SYNC_TOKEN: TOKEN };
  const first = await handleProvisionTenant(
    provisionRequest({ tenantName: "Agro X", ownerEmail: "a@agrox.com.br", cnpj: "11222333000144", sendInviteEmail: false }),
    { db, env },
  );
  const second = await handleProvisionTenant(
    provisionRequest({ tenantName: "Agro X", ownerEmail: "b@agrox.com.br", cnpj: "11.222.333/0001-44", sendInviteEmail: false }),
    { db, env },
  );
  assert.equal(second.status, 200);
  assert.equal(second.body.companyId, first.body.companyId);
  const member = one(
    db,
    "SELECT cu.role FROM company_users cu JOIN users u ON u.id = cu.user_id WHERE u.email = 'b@agrox.com.br'",
  );
  assert.equal(member.role, "dono");
});

test("provision-tenant: Resend ausente não quebra o provisionamento; login desativado dá 409", async () => {
  const db = await freshDb();
  const env = { NUCLEO_SYNC_TOKEN: TOKEN };
  const created = await handleProvisionTenant(
    provisionRequest({ tenantName: "Sem Email", ownerEmail: "sem@email.com.br" }),
    { db, env },
  );
  assert.equal(created.status, 201);
  assert.equal(created.body.inviteEmailSent, false);
  assert.equal(created.body.inviteSkippedReason, "resend_not_configured");

  exec(db, "INSERT INTO users (name, email, password_hash, active) VALUES ('Off', 'off@loja.com.br', 'h', 0)");
  const off = await handleProvisionTenant(provisionRequest({ tenantName: "Off", ownerEmail: "off@loja.com.br" }), { db, env });
  assert.equal(off.status, 409);
});

test("provision-tenant: ai_monthly_limit é opcional, gravado na empresa e validado", async () => {
  const db = await freshDb();
  const env = { NUCLEO_SYNC_TOKEN: TOKEN };
  const base = { tenantName: "Cota IA", ownerEmail: "cota@ia.com.br", sendInviteEmail: false };

  const withoutLimit = await handleProvisionTenant(provisionRequest(base), { db, env });
  assert.equal(withoutLimit.status, 201);
  assert.equal(withoutLimit.body.ai_monthly_limit, null, "sem cota própria: segue GUMO_IA_MONTHLY_LIMIT");
  const companyId = withoutLimit.body.companyId;

  const set = await handleProvisionTenant(provisionRequest({ ...base, ai_monthly_limit: 750 }), { db, env });
  assert.equal(set.status, 200);
  assert.equal(set.body.ai_monthly_limit, 750);
  assert.equal(Number(one(db, "SELECT ai_monthly_limit AS l FROM companies WHERE id = ?", companyId).l), 750);

  // Reenvio sem o campo mantém a cota gravada.
  const keep = await handleProvisionTenant(provisionRequest(base), { db, env });
  assert.equal(keep.body.ai_monthly_limit, 750);

  // Aliases aceitos e teto de segurança.
  await handleProvisionTenant(provisionRequest({ ...base, aiMonthlyLimit: "300" }), { db, env });
  assert.equal(Number(one(db, "SELECT ai_monthly_limit AS l FROM companies WHERE id = ?", companyId).l), 300);
  const capped = await handleProvisionTenant(provisionRequest({ ...base, ai_monthly_limit: 10_000_000 }), { db, env });
  assert.equal(capped.body.ai_monthly_limit, 100_000);

  for (const bad of [0, -5, 1.5, "muito"]) {
    const res = await handleProvisionTenant(provisionRequest({ ...base, ai_monthly_limit: bad }), { db, env });
    assert.equal(res.status, 400, `ai_monthly_limit=${bad}`);
  }
  assert.equal(Number(one(db, "SELECT ai_monthly_limit AS l FROM companies WHERE id = ?", companyId).l), 100_000);

  // A cota gravada é a que a Gumô IA aplica para a empresa.
  const quota = await resolveAiQuota(db, { companyId, userEmail: "cota@ia.com.br", monthKey: "2026-12", defaultLimit: 200 });
  assert.equal(quota.limit, 100_000);
});
