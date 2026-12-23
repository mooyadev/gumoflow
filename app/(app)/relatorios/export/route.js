import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all } from "@/lib/db";
import { buildReportCsv, reportCsvFileName } from "@/lib/report-csv";
import { denyUnless } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";

export const runtime = "nodejs";

const PERIODS = [
  { dias: 30, label: "30 dias" },
  { dias: 90, label: "90 dias" },
  { dias: 365, label: "12 meses" },
  { dias: 0, label: "Tudo" },
];

const SOLD = "('aprovado', 'separacao', 'enviado', 'entregue')";

export async function GET(request) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const denied = denyUnless(await getCompanyAccess(user, company.id), "relatorios");
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const rawDays = searchParams.get("dias");
  const chosen = rawDays === null ? 30 : Number(rawDays);
  const activePeriod = PERIODS.find((period) => period.dias === chosen) ?? PERIODS[0];
  const days = activePeriod.dias;
  const filter = days > 0 ? "AND o.created_at >= datetime('now', ?)" : "";
  const paramsSql = days > 0 ? [company.id, `-${days} days`] : [company.id];

  const [totalsRows, topClients, topProducts, byStatus, orders] = await Promise.all([
    all(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(o.total_cents), 0) AS total
         FROM orders o
        WHERE o.company_id = ? AND o.status IN ${SOLD} ${filter}`,
      paramsSql,
    ),
    all(
      `SELECT c.name, COUNT(*) AS orders, COALESCE(SUM(o.total_cents), 0) AS total
         FROM orders o
         JOIN clients c ON c.id = o.client_id
        WHERE o.company_id = ? AND o.status IN ${SOLD} ${filter}
        GROUP BY c.id
        ORDER BY total DESC
        LIMIT 20`,
      paramsSql,
    ),
    all(
      `SELECT i.description, SUM(i.quantity) AS quantity,
              COALESCE(SUM(i.quantity * i.unit_price_cents), 0) AS total
         FROM order_items i
         JOIN orders o ON o.id = i.order_id
        WHERE o.company_id = ? AND o.status IN ${SOLD} ${filter}
        GROUP BY i.description
        ORDER BY total DESC
        LIMIT 50`,
      paramsSql,
    ),
    all(
      `SELECT o.status, COUNT(*) AS total
         FROM orders o
        WHERE o.company_id = ? ${filter}
        GROUP BY o.status`,
      paramsSql,
    ),
    all(
      `SELECT o.number, o.status, o.total_cents, o.created_at, c.name AS client_name
         FROM orders o
         JOIN clients c ON c.id = o.client_id
        WHERE o.company_id = ? AND o.status IN ${SOLD} ${filter}
        ORDER BY o.created_at DESC, o.id DESC`,
      paramsSql,
    ),
  ]);

  const totals = totalsRows[0];
  const confirmedCount = Number(totals?.orders ?? 0);
  const sumCents = Number(totals?.total ?? 0);
  const averageCents = confirmedCount > 0 ? Math.round(sumCents / confirmedCount) : 0;
  const totalRecords = byStatus.reduce((acc, row) => acc + Number(row.total ?? 0), 0);
  const conversionRate = totalRecords > 0 ? Math.round((confirmedCount / totalRecords) * 100) : 0;

  const csv = buildReportCsv({
    companyName: company.name,
    periodLabel: activePeriod.label,
    sumCents,
    confirmedCount,
    totalRecords,
    averageCents,
    conversionRate,
    topProducts,
    topClients,
    byStatus,
    orders,
  });

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${reportCsvFileName(company.name, activePeriod.label)}"`,
      "Cache-Control": "no-store",
    },
  });
}
