import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all } from "@/lib/db";
import { formatDate, orderNumber } from "@/lib/format";
import { STATUS } from "@/lib/status";
import { OrdersClient } from "./orders-client";

export const metadata = { title: "Pedidos — Gumô Flow" };

export default async function OrdersPage({ searchParams }) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const params = await searchParams;
  const initialFilter = params?.status && STATUS[params.status] ? params.status : "todos";

  const rawRows = await all(
    `SELECT o.id, o.number, o.status, o.total_cents, o.created_at,
            c.name AS client_name,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS items_count
       FROM orders o
       JOIN clients c ON c.id = o.client_id
      WHERE o.company_id = ?
      ORDER BY o.created_at DESC, o.id DESC`,
    [company.id],
  );

  const orders = rawRows.map((row) => ({
    id: Number(row.id),
    numberFormatted: orderNumber(row.number),
    status: row.status,
    totalCents: Number(row.total_cents || 0),
    dateFormatted: formatDate(row.created_at),
    clientName: row.client_name || "Sem nome",
    itemsCount: Number(row.items_count || 0),
  }));

  const statusList = Object.entries(STATUS).map(([key, value]) => ({
    key,
    label: value.label,
    cls: value.cls,
  }));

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

      <OrdersClient
        orders={orders}
        statusList={statusList}
        initialFilter={initialFilter}
      />
    </>
  );
}
