import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getCompanyRole } from "@/lib/roles";
import { all } from "@/lib/db";
import { brl } from "@/lib/format";
import { STATUS } from "@/lib/status";

export const metadata = { title: "Relatórios — Gumô Flow" };

const PERIODS = [
  { dias: 30, label: "30 dias" },
  { dias: 90, label: "90 dias" },
  { dias: 365, label: "12 meses" },
  { dias: 0, label: "Tudo" },
];

// Só pedido aprovado em diante conta como venda. Orçamento e cancelado ficam fora.
const SOLD = "('aprovado', 'separacao', 'enviado', 'entregue')";

export default async function ReportsPage({ searchParams }) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const role = await getCompanyRole(user, company.id);
  if (role !== "dono") redirect("/pedidos");

  const params = await searchParams;
  const chosen = Number(params?.dias);
  const days = PERIODS.some((period) => period.dias === chosen) ? chosen : 30;
  const filter = days > 0 ? "AND o.created_at >= datetime('now', ?)" : "";
  const paramsSql = days > 0 ? [company.id, `-${days} days`] : [company.id];

  const totals = (
    await all(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(o.total_cents), 0) AS total
         FROM orders o
        WHERE o.company_id = ? AND o.status IN ${SOLD} ${filter}`,
      paramsSql,
    )
  )[0];

  const topClients = await all(
    `SELECT c.name, COUNT(*) AS orders, COALESCE(SUM(o.total_cents), 0) AS total
       FROM orders o
       JOIN clients c ON c.id = o.client_id
      WHERE o.company_id = ? AND o.status IN ${SOLD} ${filter}
      GROUP BY c.id
      ORDER BY total DESC
      LIMIT 5`,
    paramsSql,
  );

  const topProducts = await all(
    `SELECT i.description, SUM(i.quantity) AS quantity,
            COALESCE(SUM(i.quantity * i.unit_price_cents), 0) AS total
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
      WHERE o.company_id = ? AND o.status IN ${SOLD} ${filter}
      GROUP BY i.description
      ORDER BY total DESC
      LIMIT 8`,
    paramsSql,
  );

  const byStatus = await all(
    `SELECT o.status, COUNT(*) AS total
       FROM orders o
      WHERE o.company_id = ? ${filter}
      GROUP BY o.status`,
    paramsSql,
  );

  const count = Number(totals?.orders ?? 0);
  const sum = Number(totals?.total ?? 0);
  const average = count > 0 ? Math.round(sum / count) : 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Relatórios</h1>
          <p className="muted">Vendas de {company.name || "sua empresa"} por período.</p>
        </div>
      </div>

      <div className="chips">
        {PERIODS.map((period) => (
          <Link
            key={period.dias}
            href={period.dias === 30 ? "/relatorios" : `/relatorios?dias=${period.dias}`}
            className={days === period.dias ? "chip active" : "chip"}
          >
            {period.label}
          </Link>
        ))}
      </div>

      <div className="summary">
        <div className="summary-line">
          <span className="muted">Total vendido</span>
          <strong>{brl(sum)}</strong>
        </div>
        <div className="summary-line">
          <span className="muted">Pedidos</span>
          <strong>{count}</strong>
        </div>
        <div className="summary-line summary-total">
          <span>Ticket médio</span>
          <strong>{brl(average)}</strong>
        </div>
      </div>

      <div className="order-grid">
        <section className="card">
          <h2>Mais vendidos</h2>
          {topProducts.length === 0 ? (
            <p className="muted small">Nenhuma venda neste período.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th className="right">Qtd</th>
                    <th className="right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {topProducts.map((row) => (
                    <tr key={row.description}>
                      <td>{row.description}</td>
                      <td className="right muted">{row.quantity}</td>
                      <td className="right strong">{brl(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="card">
          <h2>Por cliente</h2>
          {topClients.length === 0 ? (
            <p className="muted small">Nenhuma venda neste período.</p>
          ) : (
            <div className="stack">
              {topClients.map((row) => (
                <div key={row.name} className="row-between">
                  <span>
                    <strong>{row.name}</strong>
                    <span className="muted small">
                      {" "}
                      · {row.orders} {row.orders === 1 ? "pedido" : "pedidos"}
                    </span>
                  </span>
                  <span className="strong">{brl(row.total)}</span>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      <section className="card mt">
        <h2>Situação dos pedidos no período</h2>
        <div className="chips">
          {byStatus.map((row) => (
            <span key={row.status} className={`badge ${STATUS[row.status]?.cls ?? "badge-plain"}`}>
              {STATUS[row.status]?.label ?? row.status}: {row.total}
            </span>
          ))}
        </div>
      </section>
    </>
  );
}
