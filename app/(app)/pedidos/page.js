import Link from "next/link";
import { headers } from "next/headers";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { computeOnboardingSteps } from "@/lib/onboarding";
import { getOnboardingCounts } from "@/lib/onboarding-data";
import { get, getDB } from "@/lib/db";
import { formatDate, formatRelativeTime, orderNumber } from "@/lib/format";
import { countInactiveClients } from "@/lib/inactive-clients";
import { loadOrdersPage, parseOrderListParams, withoutRevenue } from "@/lib/orders-list";
import { canSeeRevenue } from "@/lib/permissions";
import { quoteRadarState } from "@/lib/quote-radar";
import { getCompanyAccess } from "@/lib/roles";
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
  const listParams = parseOrderListParams(params);
  const feedbackOrderId = Number(params?.pedido);

  const proto = requestHeaders.get("x-forwarded-proto") ?? "https";
  const host = requestHeaders.get("host") ?? "";
  const origin = host ? `${proto}://${host}` : "";

  const db = await getDB();
  const [access, pageData, counts, inactive, feedbackRow] = await Promise.all([
    getCompanyAccess(user, company.id),
    loadOrdersPage(db, { companyId: company.id, ...listParams }),
    getOnboardingCounts(company.id),
    countInactiveClients(db, { companyId: company.id }),
    Number.isInteger(feedbackOrderId) && feedbackOrderId > 0
      ? get("SELECT id, number, status FROM orders WHERE id = ? AND company_id = ?", [
          feedbackOrderId,
          company.id,
        ])
      : null,
  ]);
  const onboardingSteps = computeOnboardingSteps({ companyName: company.name, ...counts });

  const nowMs = Date.now();
  const orders = pageData.rows.map((row) => {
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
      isCatalogo: Number(row.is_catalogo) === 1,
      radar: {
        state: quoteRadarState(row),
        viewCount: Number(row.view_count || 0),
        lastViewed: formatRelativeTime(row.last_viewed_at, nowMs),
      },
    };
  });

  const feedbackOrder = feedbackRow
    ? {
        id: Number(feedbackRow.id),
        numberFormatted: orderNumber(feedbackRow.number),
        status: feedbackRow.status,
      }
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

      {inactive[30] > 0 && (
        <Link href="/clientes/inativos" className="gf-inactive-card">
          <span>
            <strong>
              {inactive[30] === 1 ? "1 cliente está" : `${inactive[30]} clientes estão`} há 30 dias ou mais sem comprar
            </strong>
            <span className="gf-client-sub">Chame no WhatsApp ou repita o último pedido em 1 clique.</span>
          </span>
          <span>Ver<span className="gf-label-long"> clientes</span> →</span>
        </Link>
      )}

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

      {params?.erro === "conflito" && (
        <p className="alert">
          {feedbackOrder ? `O pedido #${feedbackOrder.numberFormatted}` : "Este pedido"} mudou de
          situação ao mesmo tempo (ou a mudança não é permitida nesta etapa). Nada foi alterado no
          estoque.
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
        filter={listParams.status}
        query={listParams.q}
        page={pageData.page}
        pageCount={pageData.pageCount}
        total={pageData.total}
        pageSize={pageData.pageSize}
        counts={pageData.counts}
        kpis={canSeeRevenue(access) ? pageData.kpis : withoutRevenue(pageData.kpis)}
      />
    </>
  );
}
