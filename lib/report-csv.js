import { formatDate, orderNumber } from "./format.js";
import { statusLabel } from "./status.js";

function cell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function money(cents) {
  return (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
}

function line(values) {
  return values.map(cell).join(";");
}

export function reportCsvFileName(companyName, periodLabel) {
  const slugify = (val, fallback) =>
    String(val || fallback)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || fallback;

  const companySlug = slugify(companyName, "empresa");
  const periodSlug = slugify(periodLabel, "periodo");
  const today = new Date().toISOString().slice(0, 10);
  return `relatorio-vendas-${companySlug}-${periodSlug}-${today}.csv`;
}

/**
 * Monta o CSV de resumo de vendas do período compatível com Excel
 * (UTF-8 com BOM, separador ';' e valores monetários com vírgula).
 */
export function buildReportCsv({
  companyName,
  periodLabel,
  sumCents,
  confirmedCount,
  totalRecords,
  averageCents,
  conversionRate,
  topProducts = [],
  topClients = [],
  byStatus = [],
  orders = [],
}) {
  const rows = [
    line(["Relatório de Vendas — Gumô Flow", companyName || "Sem nome", periodLabel]),
    line(["Gerado em", formatDate(new Date().toISOString())]),
    [],
    line(["RESUMO DO PERÍODO"]),
    line(["Indicador", "Valor"]),
    line(["Total vendido (R$)", money(sumCents)]),
    line(["Pedidos confirmados", confirmedCount]),
    line(["Total de orçamentos e pedidos", totalRecords]),
    line(["Taxa de conversão (%)", `${conversionRate}%`]),
    line(["Ticket médio (R$)", money(averageCents)]),
    [],
    line(["MAIS VENDIDOS"]),
    line(["Produto", "Quantidade", "Total (R$)"]),
    ...topProducts.map((row) => line([row.description, row.quantity, money(row.total)])),
    [],
    line(["POR CLIENTE"]),
    line(["Cliente", "Pedidos", "Total (R$)"]),
    ...topClients.map((row) => line([row.name, row.orders, money(row.total)])),
    [],
    line(["SITUAÇÃO DOS PEDIDOS NO PERÍODO"]),
    line(["Status", "Quantidade"]),
    ...byStatus.map((row) => line([statusLabel(row.status), row.total])),
  ];

  if (orders.length > 0) {
    rows.push(
      [],
      line(["PEDIDOS CONFIRMADOS NO PERÍODO"]),
      line(["Número", "Data", "Cliente", "Status", "Total (R$)"]),
      ...orders.map((order) =>
        line([
          `#${orderNumber(order.number)}`,
          formatDate(order.created_at),
          order.client_name,
          statusLabel(order.status),
          money(order.total_cents),
        ]),
      ),
    );
  }

  // UTF-8 BOM + CRLF + ';' para o Excel abrir acentos e colunas corretamente.
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
