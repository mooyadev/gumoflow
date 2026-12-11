import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all } from "@/lib/db";
import { brl, formatDate, orderNumber } from "@/lib/format";
import { STATUS } from "@/lib/status";

export const metadata = { title: "Pedidos — Gumô Flow" };

const SELECT_ORDER = `
  SELECT o.id, o.number, o.status, o.total_cents, o.created_at, c.name AS client_name
    FROM orders o
    JOIN clients c ON c.id = o.client_id
`;

export default async function OrdersPage({ searchParams }) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const params = await searchParams;
  const filter = params?.status && STATUS[params.status] ? params.status : null;

  const rows = filter
    ? await all(
        `${SELECT_ORDER} WHERE o.company_id = ? AND o.status = ? ORDER BY o.created_at DESC, o.id DESC`,
        [company.id, filter],
      )
    : await all(`${SELECT_ORDER} WHERE o.company_id = ? ORDER BY o.created_at DESC, o.id DESC`, [
        company.id,
      ]);

  const counts = new Map(
    (
      await all("SELECT status, COUNT(*) AS total FROM orders WHERE company_id = ? GROUP BY status", [
        company.id,
      ])
    ).map((row) => [row.status, row.total]),
  );
  const allCount = [...counts.values()].reduce((sum, n) => sum + n, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pedidos</h1>
          <p className="muted">
            Orçamentos e pedidos de {company.name || "sua empresa"}, do mais novo para o mais antigo.
          </p>
        </div>
        <Link href="/pedidos/novo" className="btn btn-primary">
          + Novo orçamento
        </Link>
      </div>

      <div className="chips">
        <Link href="/pedidos" className={filter ? "chip" : "chip active"}>
          Todos <span>{allCount}</span>
        </Link>
        {Object.entries(STATUS).map(([key, value]) => (
          <Link
            key={key}
            href={`/pedidos?status=${key}`}
            className={filter === key ? "chip active" : "chip"}
          >
            {value.label} <span>{counts.get(key) ?? 0}</span>
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="card empty">
          <h2>Nenhum pedido aqui</h2>
          <p className="muted">Crie o primeiro orçamento para começar.</p>
          <Link href="/pedidos/novo" className="btn btn-primary">
            + Novo orçamento
          </Link>
        </div>
      ) : (
        <>
          <div className="card table-wrap only-desktop">
            <table className="table">
              <thead>
                <tr>
                  <th>Nº</th>
                  <th>Cliente</th>
                  <th>Data</th>
                  <th>Status</th>
                  <th className="right">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="mono muted">#{orderNumber(row.number)}</td>
                    <td>
                      <Link href={`/pedidos/${row.id}`} className="link-strong">
                        {row.client_name}
                      </Link>
                    </td>
                    <td className="muted">{formatDate(row.created_at)}</td>
                    <td>
                      <span className={`badge ${STATUS[row.status].cls}`}>{STATUS[row.status].label}</span>
                    </td>
                    <td className="right strong">{brl(row.total_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="only-mobile list">
            {rows.map((row) => (
              <Link key={row.id} href={`/pedidos/${row.id}`} className="card row-card">
                <div className="row-between">
                  <span className="mono muted">#{orderNumber(row.number)}</span>
                  <span className={`badge ${STATUS[row.status].cls}`}>{STATUS[row.status].label}</span>
                </div>
                <div className="row-between">
                  <strong>{row.client_name}</strong>
                  <span className="strong">{brl(row.total_cents)}</span>
                </div>
                <span className="muted small">{formatDate(row.created_at)}</span>
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
}
