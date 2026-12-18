import Link from "next/link";
import { headers } from "next/headers";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { computeOnboardingSteps } from "@/lib/onboarding";
import { getOnboardingCounts } from "@/lib/onboarding-data";
import { all } from "@/lib/db";
import { formatDate, orderNumber } from "@/lib/format";
import { nextStatus, STATUS } from "@/lib/status";
import { buildOrderWhatsAppUrl, normalizeBrazilPhone } from "@/lib/whatsapp";
import { OrdersClient } from "./orders-client";
import { FirstStepsChecklist } from "../first-steps";

export const metadata = { title: "Pedidos — Gumô Flow" };

function quoteIdleDays(createdAt, nowMs) {
  if (!createdAt) return 0;
  const iso = String(createdAt).includes("T") ? createdAt : `${createdAt}Z`.replace(" ", "T");
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 0;
  const diffDays = Math.floor((nowMs - parsed) / 86_400_000);
  return diffDays >= 3 ? diffDays : 0;
}

export default async function OrdersPage({ searchParams }) {
  const user = await requireUser();
  const [company, params, requestHeaders] = await Promise.all([
    requireCompany(user.id),
    searchParams,
    headers(),
  ]);
  const initialFilter = params?.status && STATUS[params.status] ? params.status : "todos";
  const feedbackOrderId = Number(params?.pedido);

  const proto = requestHeaders.get("x-forwarded-proto") ?? "https";
  const host = requestHeaders.get("host") ?? "";
  const origin = host ? `${proto}://${host}` : "";

  const rawRows = await all(
    `SELECT o.id, o.number, o.status, o.total_cents, o.created_at, o.share_token,
            c.name AS client_name, c.phone AS client_phone,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS items_count
       FROM orders o
       JOIN clients c ON c.id = o.client_id
      WHERE o.company_id = ?
      ORDER BY o.created_at DESC, o.id DESC`,
    [company.id],
  );

  const counts = await getOnboardingCounts(company.id);
  const onboardingSteps = computeOnboardingSteps({ companyName: company.name, ...counts });

  const nowMs = Date.now();
  const orders = rawRows.map((row) => {
    const numberFormatted = orderNumber(row.number);
    const totalCents = Number(row.total_cents || 0);
    const clientName = row.client_name || "Sem nome";
    return {
      id: Number(row.id),
      numberFormatted,
      status: row.status,
      nextStatusKey: nextStatus(row.status),
      staleDays: row.status === "orcamento" ? quoteIdleDays(row.created_at, nowMs) : 0,
      totalCents,
      dateFormatted: formatDate(row.created_at),
      clientName,
      hasPhone: Boolean(normalizeBrazilPhone(row.client_phone)),
      whatsappUrl: buildOrderWhatsAppUrl({
        clientName,
        clientPhone: row.client_phone,
        numberFormatted,
        status: row.status,
        totalCents,
        shareToken: row.share_token || "",
        origin,
      }),
      itemsCount: Number(row.items_count || 0),
    };
  });

  const feedbackOrder = Number.isInteger(feedbackOrderId)
    ? orders.find((o) => o.id === feedbackOrderId)
    : null;

  const statusList = Object.entries(STATUS).map(([key, value]) => ({
    key,
    label: value.label,
    cls: value.cls,
  }));

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Pedidos</h1>
          <p className="muted">
            Orçamentos e pedidos de {company.name || "sua empresa"}, do mais novo para o mais antigo.
          </p>
        </div>
        <Link href="/pedidos/novo" className="btn btn-primary gf-head-cta" aria-label="Novo orçamento" data-tour="novo-pedido">
          <span>+ Novo<span className="gf-label-long"> orçamento</span></span>
        </Link>
      </div>

      <FirstStepsChecklist userId={user.id} companyId={company.id} steps={onboardingSteps} />

      {params?.erro === "estoque" && (
        <p className="alert">
          Estoque insuficiente para separar{" "}
          {feedbackOrder ? (
            <Link href={`/pedidos/${feedbackOrder.id}`} className="gf-inline-link">
              o pedido #{feedbackOrder.numberFormatted}
            </Link>
          ) : (
            "este pedido"
          )}
          . Ajuste o estoque no{" "}
          <Link href="/catalogo" className="gf-inline-link">
            catálogo
          </Link>
          .
        </p>
      )}

      {params?.ok === "status" && feedbackOrder && (
        <p className="ok">
          Pedido #{feedbackOrder.numberFormatted} atualizado para{" "}
          <strong>{STATUS[feedbackOrder.status]?.label ?? feedbackOrder.status}</strong>.
        </p>
      )}

      <OrdersClient
        orders={orders}
        statusList={statusList}
        initialFilter={initialFilter}
      />
    </>
  );
}
