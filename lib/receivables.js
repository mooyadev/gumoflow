// Recebíveis (parcelas de pedidos confirmados) — v1.15.0.
//
// Tudo recebe `db` (D1 ou adaptador compatível) para ser testado com SQLite real.
// Toda consulta filtra por `company_id` (isolamento multi-tenant).
//
// Geração: ao confirmar o pedido (orçamento → aprovado, por qualquer caminho), as
// parcelas nascem da condição de pagamento e do total gravado. O INSERT OR IGNORE com
// índice único (pedido_id, numero_parcela) torna a geração idempotente: dois cliques
// ou duas abas não duplicam parcelas.

import { todayInSaoPaulo } from "./order-commercial.js";
import { buildInstallmentPlan, DEFAULT_PAYMENT_TERMS } from "./payment-terms.js";

// Pedidos cujas parcelas valem (confirmados e não cancelados).
const CONFIRMED = "('aprovado', 'separacao', 'enviado', 'entregue')";
const MAX_ROWS = 300;

function changesOf(result) {
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}

function insertStatements(db, { companyId, orderId, plan }) {
  return plan.map((parcela) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO pedido_parcelas (company_id, pedido_id, numero_parcela, valor_cents, vencimento, status)
         SELECT ?, o.id, ?, ?, ?, 'pendente'
           FROM orders o
          WHERE o.id = ? AND o.company_id = ? AND o.status IN ${CONFIRMED}`,
      )
      .bind(companyId, parcela.numero, parcela.valorCents, parcela.vencimento, orderId, companyId),
  );
}

async function loadOrder(db, companyId, orderId) {
  return db
    .prepare("SELECT id, status, total_cents, payment_terms FROM orders WHERE id = ? AND company_id = ?")
    .bind(orderId, companyId)
    .first();
}

/**
 * Gera as parcelas de um pedido confirmado que ainda não tem nenhuma.
 * → { ok: true, created } | { ok: false, reason: "not_found" | "not_confirmed" }
 */
export async function ensureOrderInstallments(db, { companyId, orderId, today = todayInSaoPaulo() }) {
  const order = await loadOrder(db, companyId, orderId);
  if (!order) return { ok: false, reason: "not_found" };
  if (!CONFIRMED.includes(`'${order.status}'`)) return { ok: false, reason: "not_confirmed" };

  const existing = await db
    .prepare("SELECT COUNT(*) AS n FROM pedido_parcelas WHERE pedido_id = ? AND company_id = ?")
    .bind(order.id, companyId)
    .first();
  if (Number(existing?.n ?? 0) > 0) return { ok: true, created: 0 };

  const plan = buildInstallmentPlan({
    totalCents: Number(order.total_cents) || 0,
    terms: order.payment_terms || DEFAULT_PAYMENT_TERMS,
    baseDate: today,
  });
  if (plan.length === 0) return { ok: true, created: 0 };

  const results = await db.batch(insertStatements(db, { companyId, orderId: order.id, plan }));
  return { ok: true, created: results.reduce((sum, result) => sum + changesOf(result), 0) };
}

/**
 * Refaz as parcelas de um pedido confirmado (edição do total ou da condição).
 * Se alguma parcela já foi paga, nada muda: o recebido não é reescrito.
 * → { ok: true, created } | { ok: false, reason: "not_found" | "not_confirmed" | "paid" }
 */
export async function regenerateOrderInstallments(db, { companyId, orderId, today = todayInSaoPaulo() }) {
  const order = await loadOrder(db, companyId, orderId);
  if (!order) return { ok: false, reason: "not_found" };
  if (!CONFIRMED.includes(`'${order.status}'`)) return { ok: false, reason: "not_confirmed" };

  const paid = await db
    .prepare("SELECT 1 AS x FROM pedido_parcelas WHERE pedido_id = ? AND company_id = ? AND status = 'pago' LIMIT 1")
    .bind(order.id, companyId)
    .first();
  if (paid) return { ok: false, reason: "paid" };

  // Vencimentos continuam contados da confirmação original (data em que as parcelas
  // nasceram, no fuso de Brasília), não do dia da edição.
  const first = await db
    .prepare("SELECT MIN(created_at) AS created_at FROM pedido_parcelas WHERE pedido_id = ? AND company_id = ?")
    .bind(order.id, companyId)
    .first();
  const confirmedAt = first?.created_at ? new Date(`${String(first.created_at).replace(" ", "T")}Z`) : null;
  const baseDate =
    confirmedAt && !Number.isNaN(confirmedAt.getTime()) ? todayInSaoPaulo(confirmedAt) : today;

  const plan = buildInstallmentPlan({
    totalCents: Number(order.total_cents) || 0,
    terms: order.payment_terms || DEFAULT_PAYMENT_TERMS,
    baseDate,
  });
  const noPaid = "NOT EXISTS (SELECT 1 FROM pedido_parcelas WHERE pedido_id = ? AND status = 'pago')";
  const results = await db.batch([
    db
      .prepare(`DELETE FROM pedido_parcelas WHERE pedido_id = ? AND company_id = ? AND ${noPaid}`)
      .bind(order.id, companyId, order.id),
    ...insertStatements(db, { companyId, orderId: order.id, plan }),
  ]);
  return { ok: true, created: results.slice(1).reduce((sum, result) => sum + changesOf(result), 0) };
}

/** "Marcar como pago" em 1 clique. → { ok: true } | { ok: false, reason: "not_found" } */
export async function markInstallmentPaid(db, { companyId, parcelaId }) {
  const id = Number(parcelaId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, reason: "not_found" };
  const result = await db
    .prepare(
      `UPDATE pedido_parcelas
          SET status = 'pago', paid_at = datetime('now')
        WHERE id = ? AND company_id = ? AND status <> 'pago'`,
    )
    .bind(id, companyId)
    .run();
  if (changesOf(result) === 1) return { ok: true };
  const row = await db
    .prepare("SELECT status FROM pedido_parcelas WHERE id = ? AND company_id = ?")
    .bind(id, companyId)
    .first();
  return row?.status === "pago" ? { ok: true, already: true } : { ok: false, reason: "not_found" };
}

/**
 * Desfaz um "Marcar como pago": a parcela volta a pendente ou atrasada conforme o
 * vencimento, sem data de pagamento. Em pedido cancelado ela é removida, porque o
 * cancelamento já apaga as parcelas em aberto.
 * → { ok: true } | { ok: false, reason: "not_paid" }
 */
export async function undoInstallmentPayment(db, { companyId, parcelaId, today = todayInSaoPaulo() }) {
  const id = Number(parcelaId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, reason: "not_paid" };
  const canceled = `EXISTS (SELECT 1 FROM orders o
          WHERE o.id = pedido_parcelas.pedido_id AND o.company_id = pedido_parcelas.company_id
            AND o.status = 'cancelado')`;
  const results = await db.batch([
    db
      .prepare(`DELETE FROM pedido_parcelas WHERE id = ? AND company_id = ? AND status = 'pago' AND ${canceled}`)
      .bind(id, companyId),
    db
      .prepare(
        `UPDATE pedido_parcelas
            SET status = CASE WHEN vencimento < ? THEN 'atrasado' ELSE 'pendente' END, paid_at = NULL
          WHERE id = ? AND company_id = ? AND status = 'pago'`,
      )
      .bind(today, id, companyId),
  ]);
  return results.some((result) => changesOf(result) === 1) ? { ok: true } : { ok: false, reason: "not_paid" };
}

/** Pendentes com vencimento passado passam a "atrasado" (guardado para relatórios). */
export async function refreshOverdue(db, { companyId, today = todayInSaoPaulo() }) {
  await db
    .prepare(
      "UPDATE pedido_parcelas SET status = 'atrasado' WHERE company_id = ? AND status = 'pendente' AND vencimento < ?",
    )
    .bind(companyId, today)
    .run();
}

const FILTER_SQL = {
  pendentes: { where: "p.status <> 'pago'", order: "p.vencimento ASC, p.id ASC" },
  hoje: { where: "p.status <> 'pago' AND p.vencimento = ?", order: "p.id ASC", today: true },
  atrasadas: { where: "p.status <> 'pago' AND p.vencimento < ?", order: "p.vencimento ASC, p.id ASC", today: true },
  pagas: { where: "p.status = 'pago'", order: "p.paid_at DESC, p.id DESC" },
};

/**
 * Lista + contagens e somas por filtro. Parcelas em aberto de pedido cancelado não
 * aparecem (o cancelamento já as remove; a condição é só uma segunda garantia).
 */
export async function listReceivables(db, { companyId, filter = "pendentes", today = todayInSaoPaulo() }) {
  await refreshOverdue(db, { companyId, today });
  const chosen = FILTER_SQL[filter] ?? FILTER_SQL.pendentes;
  const visible = "(p.status = 'pago' OR o.status <> 'cancelado')";

  const { results } = await db
    .prepare(
      `SELECT p.id, p.pedido_id, p.numero_parcela, p.valor_cents, p.vencimento, p.status, p.paid_at,
              o.number AS order_number, o.payment_terms,
              (SELECT COUNT(*) FROM pedido_parcelas x WHERE x.pedido_id = p.pedido_id AND x.company_id = p.company_id) AS total_parcelas,
              c.name AS client_name, c.phone AS client_phone
         FROM pedido_parcelas p
         JOIN orders o ON o.id = p.pedido_id AND o.company_id = p.company_id
         JOIN clients c ON c.id = o.client_id
        WHERE p.company_id = ? AND ${visible} AND ${chosen.where}
        ORDER BY ${chosen.order}
        LIMIT ${MAX_ROWS}`,
    )
    .bind(...(chosen.today ? [companyId, today] : [companyId]))
    .all();

  const summary = await db
    .prepare(
      `SELECT
          SUM(CASE WHEN p.status <> 'pago' THEN 1 ELSE 0 END) AS pendentes_n,
          COALESCE(SUM(CASE WHEN p.status <> 'pago' THEN p.valor_cents END), 0) AS pendentes_cents,
          SUM(CASE WHEN p.status <> 'pago' AND p.vencimento = ? THEN 1 ELSE 0 END) AS hoje_n,
          COALESCE(SUM(CASE WHEN p.status <> 'pago' AND p.vencimento = ? THEN p.valor_cents END), 0) AS hoje_cents,
          SUM(CASE WHEN p.status <> 'pago' AND p.vencimento < ? THEN 1 ELSE 0 END) AS atrasadas_n,
          COALESCE(SUM(CASE WHEN p.status <> 'pago' AND p.vencimento < ? THEN p.valor_cents END), 0) AS atrasadas_cents,
          SUM(CASE WHEN p.status = 'pago' THEN 1 ELSE 0 END) AS pagas_n,
          COALESCE(SUM(CASE WHEN p.status = 'pago' THEN p.valor_cents END), 0) AS pagas_cents
         FROM pedido_parcelas p
         JOIN orders o ON o.id = p.pedido_id AND o.company_id = p.company_id
        WHERE p.company_id = ? AND ${visible}`,
    )
    .bind(today, today, today, today, companyId)
    .first();

  const pick = (key) => ({
    count: Number(summary?.[`${key}_n`] ?? 0),
    cents: Number(summary?.[`${key}_cents`] ?? 0),
  });
  return {
    rows: results ?? [],
    summary: {
      pendentes: pick("pendentes"),
      hoje: pick("hoje"),
      atrasadas: pick("atrasadas"),
      pagas: pick("pagas"),
    },
  };
}

/** Parcelas de um pedido (tela do pedido). */
export async function loadOrderInstallments(db, { companyId, orderId }) {
  const { results } = await db
    .prepare(
      `SELECT id, numero_parcela, valor_cents, vencimento, status, paid_at
         FROM pedido_parcelas
        WHERE company_id = ? AND pedido_id = ?
        ORDER BY numero_parcela`,
    )
    .bind(companyId, orderId)
    .all();
  return results ?? [];
}

/**
 * Comissão por vendedor no período: pedidos confirmados com vendedor informado.
 * `sinceModifier` é o deslocamento do SQLite (ex.: "-30 days") ou null para tudo.
 */
export async function commissionByVendor(db, { companyId, sinceModifier = null }) {
  const period = sinceModifier ? "AND o.created_at >= datetime('now', ?)" : "";
  const { results } = await db
    .prepare(
      `SELECT MIN(TRIM(o.vendedor_nome)) AS vendedor,
              COUNT(*) AS pedidos,
              COALESCE(SUM(o.total_cents - COALESCE(o.frete_cents, 0) - COALESCE(o.servicos_cents, 0)), 0) AS base_cents,
              COALESCE(SUM(ROUND((o.total_cents - COALESCE(o.frete_cents, 0) - COALESCE(o.servicos_cents, 0)) * COALESCE(o.comissao_pct, 0) / 100.0)), 0) AS comissao_cents
         FROM orders o
        WHERE o.company_id = ? AND o.status IN ${CONFIRMED}
          AND o.vendedor_nome IS NOT NULL AND TRIM(o.vendedor_nome) <> '' ${period}
        GROUP BY TRIM(o.vendedor_nome) COLLATE NOCASE
        ORDER BY comissao_cents DESC, base_cents DESC
        LIMIT 50`,
    )
    .bind(...(sinceModifier ? [companyId, sinceModifier] : [companyId]))
    .all();
  return (results ?? []).map((row) => ({
    vendedor: row.vendedor,
    pedidos: Number(row.pedidos ?? 0),
    baseCents: Number(row.base_cents ?? 0),
    comissaoCents: Number(row.comissao_cents ?? 0),
  }));
}
