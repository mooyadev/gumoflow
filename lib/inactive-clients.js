// Radar de clientes inativos (30/45/60 dias sem comprar) — v1.20.0, ADR-023.
//
// "Inativo" aqui é quem já comprou e parou; não confundir com cliente desativado
// (clients.active = 0), que fica fora do radar. Só contam pedidos efetivados
// (SOLD_STATUSES): orçamento aberto e cancelado não são compra.
//
// Data da compra: criação do pedido ou, quando mais recente, a confirmação (criação
// das parcelas, lib/receivables.js). Assim um orçamento antigo convertido ontem não
// aparece como cliente parado.

import { SOLD_STATUSES } from "./status.js";

export const INACTIVE_WINDOWS = Object.freeze([30, 45, 60]);
export const DEFAULT_INACTIVE_DAYS = 30;
export const INACTIVE_LIST_LIMIT = 200;

const DAY_MS = 86_400_000;
const SOLD_SQL = SOLD_STATUSES.map((status) => `'${status}'`).join(", ");
const ORDER_BY = {
  dias: "r.purchased_at ASC, c.name COLLATE NOCASE, c.id",
  valor: "r.total_cents DESC, r.purchased_at ASC, c.id",
};

// Último pedido efetivado de cada cliente da empresa (rn = 1), com quantidade e soma.
// Parâmetro: company_id.
const RANKED_CTE = `
  WITH sold AS (
    SELECT o.id, o.client_id, o.number, o.total_cents,
           MAX(datetime(o.created_at), COALESCE(
             (SELECT datetime(MIN(p.created_at)) FROM pedido_parcelas p
               WHERE p.pedido_id = o.id AND p.company_id = o.company_id),
             datetime(o.created_at))) AS purchased_at
      FROM orders o
     WHERE o.company_id = ? AND o.status IN (${SOLD_SQL})
  ), ranked AS (
    SELECT sold.*,
           ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY purchased_at DESC, id DESC) AS rn,
           COUNT(*) OVER (PARTITION BY client_id) AS orders_count,
           SUM(total_cents) OVER (PARTITION BY client_id) AS sum_cents
      FROM sold
  )`;

const CLIENT_COLUMNS = `c.id, c.name, c.phone, c.last_contacted_at,
        r.id AS order_id, r.number, r.total_cents, r.purchased_at, r.orders_count, r.sum_cents`;

/** Data no formato do D1 ("AAAA-MM-DD HH:MM:SS", UTC). */
function sqlDate(ms) {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19);
}

function daysSince(value, nowMs) {
  const ms = Date.parse(`${String(value).replace(" ", "T")}Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / DAY_MS)) : 0;
}

function toClient(row, nowMs) {
  const ordersCount = Number(row.orders_count);
  return {
    id: Number(row.id),
    name: row.name,
    phone: row.phone ?? "",
    lastContactedAt: row.last_contacted_at ?? null,
    daysInactive: daysSince(row.purchased_at, nowMs),
    lastOrderId: Number(row.order_id),
    lastOrderNumber: Number(row.number),
    lastOrderAt: row.purchased_at,
    lastOrderCents: Number(row.total_cents),
    ordersCount,
    avgTicketCents: Math.round(Number(row.sum_cents) / ordersCount),
  };
}

const first = (value) => (Array.isArray(value) ? value[0] : value);

/** Lê `dias` (30/45/60) e `ordem` (dias/valor) da URL; o resto vira o padrão. */
export function parseInactiveParams(params) {
  const days = Number(first(params?.dias));
  const sort = String(first(params?.ordem) ?? "");
  return {
    days: INACTIVE_WINDOWS.includes(days) ? days : DEFAULT_INACTIVE_DAYS,
    sort: Object.hasOwn(ORDER_BY, sort) ? sort : "dias",
  };
}

/** Clientes ativos cuja última compra foi há `days` dias ou mais. */
export async function loadInactiveClients(
  db,
  { companyId, days = DEFAULT_INACTIVE_DAYS, sort = "dias", nowMs = Date.now(), limit = INACTIVE_LIST_LIMIT },
) {
  const { results } = await db
    .prepare(
      `${RANKED_CTE}
       SELECT ${CLIENT_COLUMNS}
         FROM ranked r
         JOIN clients c ON c.id = r.client_id AND c.company_id = ? AND c.active = 1
        WHERE r.rn = 1 AND r.purchased_at <= ?
        ORDER BY ${ORDER_BY[sort] ?? ORDER_BY.dias}
        LIMIT ?`,
    )
    .bind(companyId, companyId, sqlDate(nowMs - days * DAY_MS), limit)
    .all();
  return (results ?? []).map((row) => toClient(row, nowMs));
}

/** Quantos clientes há em cada janela → { 30, 45, 60 }. */
export async function countInactiveClients(db, { companyId, nowMs = Date.now() }) {
  const row = await db
    .prepare(
      `${RANKED_CTE}
       SELECT ${INACTIVE_WINDOWS.map((days) => `COALESCE(SUM(r.purchased_at <= ?), 0) AS d${days}`).join(", ")}
         FROM ranked r
         JOIN clients c ON c.id = r.client_id AND c.company_id = ? AND c.active = 1
        WHERE r.rn = 1`,
    )
    .bind(companyId, ...INACTIVE_WINDOWS.map((days) => sqlDate(nowMs - days * DAY_MS)), companyId)
    .first();
  return Object.fromEntries(INACTIVE_WINDOWS.map((days) => [days, Number(row?.[`d${days}`] ?? 0)]));
}

/** Resumo de compras de um cliente da empresa (último pedido efetivado), ou null. */
export async function loadLastValidOrder(db, { companyId, clientId, nowMs = Date.now() }) {
  const id = Number(clientId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = await db
    .prepare(
      `${RANKED_CTE}
       SELECT ${CLIENT_COLUMNS}
         FROM ranked r
         JOIN clients c ON c.id = r.client_id AND c.company_id = ?
        WHERE r.rn = 1 AND r.client_id = ?`,
    )
    .bind(companyId, companyId, id)
    .first();
  return row ? toClient(row, nowMs) : null;
}

/** Marca que a equipe chamou o cliente no WhatsApp (só cliente da própria empresa). */
export async function registerClientContact(db, { companyId, clientId, nowMs = Date.now() }) {
  const id = Number(clientId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false };
  const result = await db
    .prepare("UPDATE clients SET last_contacted_at = ? WHERE id = ? AND company_id = ?")
    .bind(sqlDate(nowMs), id, companyId)
    .run();
  return { ok: Number(result?.meta?.changes ?? 0) > 0 };
}

/** Selo "Contatado há Xd" ("" quando nunca houve contato). */
export function contactedLabel(value, nowMs = Date.now()) {
  if (!value) return "";
  const days = daysSince(value, nowMs);
  return days === 0 ? "Contatado hoje" : `Contatado há ${days}d`;
}
