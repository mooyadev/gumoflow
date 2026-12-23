import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { all, getDB } from "@/lib/db";
import { commissionByVendor } from "@/lib/receivables";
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

function formatBRLParts(cents) {
  const value = (Number(cents || 0) / 100).toFixed(2);
  const [intPart, decPart] = value.split(".");
  return `${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${decPart}`;
}

export default async function ReportsPage({ searchParams }) {
  const user = await requireUser();
  const [company, params] = await Promise.all([requireCompany(user.id), searchParams]);
  const access = await getCompanyAccess(user, company.id);
  if (!can(access, "relatorios")) redirect("/pedidos");

  const chosen = Number(params?.dias);
  const activePeriod = PERIODS.find((period) => period.dias === chosen) ?? PERIODS[0];
  const days = activePeriod.dias;
  const filter = days > 0 ? "AND o.created_at >= datetime('now', ?)" : "";
  const paramsSql = days > 0 ? [company.id, `-${days} days`] : [company.id];

  const db = await getDB();
  const [totalsRows, topClients, topProducts, byStatus, commissions, lowStock] = await Promise.all([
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
        LIMIT 5`,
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
        LIMIT 8`,
      paramsSql,
    ),
    all(
      `SELECT o.status, COUNT(*) AS total
         FROM orders o
        WHERE o.company_id = ? ${filter}
        GROUP BY o.status`,
      paramsSql,
    ),
    commissionByVendor(db, { companyId: company.id, sinceModifier: days > 0 ? `-${days} days` : null }),
    all(
      `SELECT id, name, code, unit, stock, min_stock
         FROM products
        WHERE company_id = ? AND active = 1 AND stock <= min_stock
        ORDER BY (stock - min_stock) ASC, name
        LIMIT 8`,
      [company.id],
    ),
  ]);
  const commissionTotal = commissions.reduce((sum, row) => sum + row.comissaoCents, 0);
  const totals = totalsRows[0];

  const count = Number(totals?.orders ?? 0);
  const sum = Number(totals?.total ?? 0);
  const average = count > 0 ? Math.round(sum / count) : 0;
  const totalRecords = byStatus.reduce((acc, row) => acc + Number(row.total ?? 0), 0);
  const conversionRate = totalRecords > 0 ? Math.round((count / totalRecords) * 100) : 0;
  const exportHref = days === 30 ? "/relatorios/export" : `/relatorios/export?dias=${days}`;

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Relatórios</h1>
          <p className="muted">Vendas de {company.name || "sua empresa"} por período.</p>
        </div>
        <div className="gf-head-actions">
          <a href={exportHref} className="btn" download>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Exportar CSV
          </a>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <section className="gf-kpi-grid gf-kpi-grid-4" aria-label="Resumo de vendas">
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Total vendido</span>
            <span className="gf-kpi-icon is-green" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="12" y1="1" x2="12" y2="23" />
                <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span className="gf-kpi-currency">R$</span>
            <span>{formatBRLParts(sum)}</span>
          </div>
          <div className="gf-kpi-meta">
            Período: {activePeriod.label.toLowerCase()}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Pedidos</span>
            <span className="gf-kpi-icon is-blue" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span>{count}</span>
          </div>
          <div className="gf-kpi-meta">
            {count === 1 ? "1 pedido confirmado" : `${count} pedidos confirmados`}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Ticket médio</span>
            <span className="gf-kpi-icon is-slate" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span className="gf-kpi-currency">R$</span>
            <span>{formatBRLParts(average)}</span>
          </div>
          <div className="gf-kpi-meta">Média por pedido vendido</div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Taxa de conversão</span>
            <span className="gf-kpi-icon is-amber" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
                <polyline points="17 6 23 6 23 12" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span>{conversionRate}%</span>
          </div>
          <div className="gf-kpi-meta">
            {totalRecords > 0
              ? `${count} de ${totalRecords} no período`
              : "Sem registros no período"}
          </div>
        </div>
      </section>

      {/* Trilha de Filtros por Período */}
      <div className="gf-toolbar">
        <div className="gf-filter-track" role="tablist" aria-label="Filtrar período dos relatórios">
          {PERIODS.map((period) => {
            const isActive = days === period.dias;
            return (
              <Link
                key={period.dias}
                href={period.dias === 30 ? "/relatorios" : `/relatorios?dias=${period.dias}`}
                role="tab"
                aria-selected={isActive}
                className={`gf-pill${isActive ? " is-active" : ""}`}
              >
                {period.label}
              </Link>
            );
          })}
        </div>
      </div>

      <div className="order-grid">
        <section className="gf-table-card">
          <div className="gf-table-head">
            <h2>Mais vendidos</h2>
          </div>
          {topProducts.length === 0 ? (
            <p className="muted small gf-table-empty">Nenhuma venda neste período.</p>
          ) : (
            <div className="gf-table-scroll">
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
                      <td>
                        <strong>{row.description}</strong>
                      </td>
                      <td className="right muted gf-num">{row.quantity}</td>
                      <td className="right gf-total-cell">{brl(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="gf-table-card">
          <div className="gf-table-head">
            <h2>Por cliente</h2>
          </div>
          {topClients.length === 0 ? (
            <p className="muted small gf-table-empty">Nenhuma venda neste período.</p>
          ) : (
            <div className="gf-table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th className="right">Pedidos</th>
                    <th className="right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {topClients.map((row) => (
                    <tr key={row.name}>
                      <td>
                        <strong>{row.name}</strong>
                      </td>
                      <td className="right muted gf-num">{row.orders}</td>
                      <td className="right gf-total-cell">{brl(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </aside>
      </div>

      <div className="order-grid mt">
        <section className="gf-table-card">
          <div className="gf-table-head">
            <h2>Comissão por vendedor</h2>
            {commissionTotal > 0 && <span className="muted small mono">Total {brl(commissionTotal)}</span>}
          </div>
          {commissions.length === 0 ? (
            <p className="muted small gf-table-empty">
              Nenhum pedido confirmado com vendedor neste período. Informe o vendedor e a comissão no
              orçamento.
            </p>
          ) : (
            <div className="gf-table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendedor</th>
                    <th className="right">Pedidos</th>
                    <th className="right">Vendido</th>
                    <th className="right">Comissão</th>
                  </tr>
                </thead>
                <tbody>
                  {commissions.map((row) => (
                    <tr key={row.vendedor}>
                      <td>
                        <strong>{row.vendedor}</strong>
                      </td>
                      <td className="right muted gf-num">{row.pedidos}</td>
                      <td className="right gf-num">{brl(row.baseCents)}</td>
                      <td className="right gf-total-cell">{brl(row.comissaoCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small gf-table-empty">Comissão sobre os itens (sem frete e serviços).</p>
        </section>

        <aside className="gf-table-card">
          <div className="gf-table-head">
            <h2>Estoque baixo</h2>
            {lowStock.length > 0 && (
              <Link href="/catalogo?filtro=baixo" className="gf-inline-link small">
                Ver no catálogo
              </Link>
            )}
          </div>
          {lowStock.length === 0 ? (
            <p className="muted small gf-table-empty">Nenhum produto no estoque mínimo.</p>
          ) : (
            <div className="gf-table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th className="right">Estoque</th>
                  </tr>
                </thead>
                <tbody>
                  {lowStock.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.name}</strong> <span className="gf-low-badge">Estoque baixo</span>
                      </td>
                      <td className="right gf-num">
                        {row.stock} / mín. {row.min_stock} {row.unit || "un"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </aside>
      </div>

      <section className="card mt gf-status-card">
        <h2>Situação dos pedidos no período</h2>
        {byStatus.length === 0 ? (
          <p className="muted small" style={{ marginTop: 10 }}>
            Nenhum pedido registrado neste período.
          </p>
        ) : (
          <div className="gf-status-chips">
            {byStatus.map((row) => (
              <span
                key={row.status}
                className={`badge ${STATUS[row.status]?.cls ?? "badge-plain"}`}
              >
                {STATUS[row.status]?.label ?? row.status}: {row.total}
              </span>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
