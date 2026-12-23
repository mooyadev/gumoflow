// Lista de pedidos com filtro, busca e paginação feitos no D1 (não no navegador),
// e exportação CSV dos pedidos filtrados. Filtro, busca e página vêm da URL
// (`?status=&q=&pagina=`), então voltar, recarregar e compartilhar o endereço
// mantêm a mesma visão.

import { csvLine } from "./csv-safe.js";
import { formatDate, orderNumber } from "./format.js";
import { SOLD_STATUSES, STATUS, statusLabel } from "./status.js";

export const ORDERS_PAGE_SIZE = 50;
export const ORDERS_EXPORT_LIMIT = 5000;
export const ORDERS_QUERY_MAX = 80;

// Filtros do radar (ADR-022): recortes dos orçamentos abertos, na mesma trilha de
// filtros dos status.
export const RADAR_FILTERS = {
  vistos: { label: "Vistos", sql: "o.status = 'orcamento' AND o.view_count > 0" },
  aprovados_cliente: {
    label: "Aprovados pelo cliente",
    sql: "o.status = 'orcamento' AND o.client_approved_at IS NOT NULL",
  },
};

function first(value) {
  return Array.isArray(value) ? value[0] : value;
}

/** Lê `status`, `q` e `pagina` de searchParams (objeto do Next ou URLSearchParams). */
export function parseOrderListParams(params) {
  const read = (key) =>
    typeof params?.get === "function" ? params.get(key) : first(params?.[key]);

  const rawStatus = String(read("status") ?? "");
  const status = Object.hasOwn(STATUS, rawStatus) || Object.hasOwn(RADAR_FILTERS, rawStatus) ? rawStatus : "todos";
  const q = String(read("q") ?? "").trim().slice(0, ORDERS_QUERY_MAX);
  const rawPage = Number(read("pagina"));
  const page = Number.isInteger(rawPage) && rawPage > 0 ? Math.min(rawPage, 10_000) : 1;
  return { status, q, page };
}

/** Monta a query string canônica da lista (sem valores padrão). */
export function buildOrderListSearch({ status = "todos", q = "", page = 1 } = {}) {
  const params = new URLSearchParams();
  if (status && status !== "todos") params.set("status", status);
  if (q) params.set("q", q);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

function escapeLike(text) {
  return text.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/**
 * Cláusula WHERE da busca: "#12" ou "0012" procura pelo número do pedido;
 * qualquer outro texto procura no nome do cliente.
 */
export function buildOrderSearchFilter({ companyId, status = "todos", q = "" }) {
  const clauses = ["o.company_id = ?"];
  const params = [companyId];

  if (Object.hasOwn(RADAR_FILTERS, status)) {
    clauses.push(RADAR_FILTERS[status].sql);
  } else if (status && status !== "todos") {
    clauses.push("o.status = ?");
    params.push(status);
  }

  const term = String(q || "").trim();
  if (term) {
    const numeric = term.replace(/^#/, "");
    if (/^\d{1,9}$/.test(numeric)) {
      clauses.push("(o.number = ? OR LOWER(c.name) LIKE ? ESCAPE '\\')");
      params.push(Number(numeric), `%${escapeLike(term.toLowerCase())}%`);
    } else {
      clauses.push("LOWER(c.name) LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(term.toLowerCase())}%`);
    }
  }

  return { where: clauses.join(" AND "), params };
}

/**
 * Página de pedidos + contagens por status + KPIs (sobre a busca atual, sem o
 * filtro de status, para os números das pílulas baterem com a lista).
 */
export async function loadOrdersPage(db, { companyId, status = "todos", q = "", page = 1, pageSize = ORDERS_PAGE_SIZE }) {
  const filtered = buildOrderSearchFilter({ companyId, status, q });
  const searchOnly = buildOrderSearchFilter({ companyId, status: "todos", q });

  const [countRow, statusRows] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS total
           FROM orders o
           JOIN clients c ON c.id = o.client_id
          WHERE ${filtered.where}`,
      )
      .bind(...filtered.params)
      .first(),
    db
      .prepare(
        `SELECT o.status, COUNT(*) AS total, COALESCE(SUM(o.total_cents), 0) AS cents,
                ${Object.entries(RADAR_FILTERS)
                  .map(([key, filter]) => `SUM(CASE WHEN ${filter.sql} THEN 1 ELSE 0 END) AS ${key}`)
                  .join(", ")}
           FROM orders o
           JOIN clients c ON c.id = o.client_id
          WHERE ${searchOnly.where}
          GROUP BY o.status`,
      )
      .bind(...searchOnly.params)
      .all(),
  ]);

  const total = Number(countRow?.total ?? 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const offset = (currentPage - 1) * pageSize;

  const { results } = await db
    .prepare(
      `SELECT o.id, o.number, o.status, o.total_cents, o.created_at,
              CASE WHEN o.share_expires_at IS NOT NULL AND o.share_expires_at > datetime('now')
                   THEN o.share_token END AS share_token,
              o.share_token IS NOT NULL AS has_share,
              o.view_count, o.last_viewed_at, o.client_approved_at,
              c.name AS client_name, c.phone AS client_phone,
              (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS items_count,
              CASE WHEN o.origin = 'catalogo_online' THEN 1 ELSE 0 END AS is_catalogo
         FROM orders o
         JOIN clients c ON c.id = o.client_id
        WHERE ${filtered.where}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ? OFFSET ?`,
    )
    .bind(...filtered.params, pageSize, offset)
    .all();

  const counts = { todos: 0 };
  for (const key of [...Object.keys(STATUS), ...Object.keys(RADAR_FILTERS)]) counts[key] = 0;
  const kpis = { orcCents: 0, orcCount: 0, aprCents: 0, aprCount: 0, totCents: 0, totCount: 0 };
  for (const row of statusRows?.results ?? []) {
    const count = Number(row.total ?? 0);
    const cents = Number(row.cents ?? 0);
    counts.todos += count;
    for (const key of Object.keys(RADAR_FILTERS)) counts[key] += Number(row[key] ?? 0);
    if (counts[row.status] !== undefined) counts[row.status] = count;
    if (row.status === "orcamento") {
      kpis.orcCents += cents;
      kpis.orcCount += count;
    } else if (SOLD_STATUSES.includes(row.status)) {
      kpis.aprCents += cents;
      kpis.aprCount += count;
    }
    if (row.status !== "cancelado") {
      kpis.totCents += cents;
      kpis.totCount += count;
    }
  }

  return {
    rows: results ?? [],
    total,
    page: currentPage,
    pageCount,
    pageSize,
    counts,
    kpis,
  };
}

/** Pedidos filtrados para exportação (todas as páginas, até o limite). */
export async function loadOrdersForExport(db, { companyId, status = "todos", q = "", limit = ORDERS_EXPORT_LIMIT }) {
  const filtered = buildOrderSearchFilter({ companyId, status, q });
  const { results } = await db
    .prepare(
      `SELECT o.number, o.status, o.total_cents, o.created_at, o.client_approved_at,
              c.name AS client_name, c.phone AS client_phone, c.document AS client_document,
              (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS items_count
         FROM orders o
         JOIN clients c ON c.id = o.client_id
        WHERE ${filtered.where}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ?`,
    )
    .bind(...filtered.params, limit)
    .all();
  return results ?? [];
}

function money(cents) {
  return (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
}

/** CSV compatível com Excel (UTF-8 com BOM, ';', CRLF) e protegido contra fórmulas. */
export function buildOrdersCsv(rows) {
  const lines = [
    csvLine([
      "Número",
      "Data",
      "Cliente",
      "CNPJ/CPF",
      "Telefone",
      "Situação",
      "Itens",
      "Total (R$)",
      "Aprovado pelo cliente em",
    ]),
  ];
  for (const row of rows) {
    lines.push(
      csvLine([
        `#${orderNumber(row.number)}`,
        formatDate(row.created_at),
        row.client_name || "",
        row.client_document || "",
        row.client_phone || "",
        statusLabel(row.status),
        Number(row.items_count || 0),
        money(row.total_cents),
        row.client_approved_at ? formatDate(row.client_approved_at) : "",
      ]),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function ordersCsvFileName({ status = "todos", today = new Date() } = {}) {
  const day = today.toISOString().slice(0, 10);
  const suffix = status && status !== "todos" ? `-${status}` : "";
  return `pedidos${suffix}-${day}.csv`;
}

/** KPIs sem os valores somados da empresa, para quem não vê faturamento. */
export function withoutRevenue({ orcCount, aprCount, totCount }) {
  return { orcCount, aprCount, totCount };
}
