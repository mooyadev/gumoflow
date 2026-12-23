import { cache } from "react";
import { notFound } from "next/navigation";
import { getRequestOrigin } from "@/lib/auth-session-core";
import { CLIENT_PAGE_METADATA } from "@/lib/pwa-install";
import { all, getDB } from "@/lib/db";
import { formatIsoDateBr, isQuoteExpired, quoteValidUntil } from "@/lib/order-commercial";
import { brl, formatDateTime, orderNumber } from "@/lib/format";
import { paymentTermsSummary } from "@/lib/payment-terms";
import { generatePixQr, normalizePixText, shouldShowPixForOrder } from "@/lib/pix";
import { findPublicOrder } from "@/lib/share-link";
import { buildOrderPreview } from "@/lib/share-preview";
import { STATUS } from "@/lib/status";
import { normalizeThemeAccent } from "@/lib/themes";
import { buildQuoteAdjustWhatsAppUrl, buildQuoteApprovedWhatsAppUrl } from "@/lib/whatsapp";
import { ApproveQuoteForm, CopyPixButton, QuoteViewBeacon } from "./public-actions";
import "./public.css";

// A mesma consulta serve à prévia do link e à página.
const loadOrder = cache(async (token) => findPublicOrder(await getDB(), token));

// Link público com token: nunca indexar e nunca vazar a URL (com o token) no Referer.
export async function generateMetadata({ params }) {
  const token = String((await params).token ?? "").trim();
  const order = await loadOrder(token);
  return {
    ...CLIENT_PAGE_METADATA,
    ...(order
      ? buildOrderPreview({ order, token: order.share_token, origin: getRequestOrigin(null) })
      : { title: "Pedido — Gumô Flow" }),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

function bytesToDataUrl(rawLogo, mime) {
  if (!rawLogo) return null;
  const bytes =
    rawLogo instanceof ArrayBuffer ? new Uint8Array(rawLogo) : Uint8Array.from(rawLogo);
  if (bytes.length === 0) return null;
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const b64 = btoa(binary);
  return `data:${mime || "image/png"};base64,${b64}`;
}

export default async function PublicOrderPage({ params }) {
  const { token } = await params;
  const cleanToken = String(token ?? "").trim();
  if (!cleanToken) notFound();

  // Token revogado ou empresa arquivada: a página some (404).
  const order = await loadOrder(cleanToken);

  if (!order) notFound();

  const items = await all(
    `SELECT id, description, unit, quantity, unit_price_cents
       FROM order_items
      WHERE order_id = ?
      ORDER BY id`,
    [order.id],
  );

  const numFormatted = orderNumber(order.number);
  const isQuote = order.status === "orcamento";
  const approved = Boolean(order.client_approved_at) && order.status !== "cancelado";
  const expired = isQuoteExpired(order) && !approved;
  const status = isQuote && approved
    ? { label: "Aprovado pelo cliente", cls: "badge-ok" }
    : expired
      ? { label: "Validade vencida", cls: "badge-warn" }
      : STATUS[order.status] ?? { label: order.status, cls: "badge-plain" };
  const docLabel = isQuote ? "Orçamento" : "Pedido";
  const pdfModel = isQuote ? "orcamento" : "pedido";
  const logoSrc = bytesToDataUrl(order.company_logo, order.company_mime);
  const companyDisplay = order.company_name?.trim() || "Gumô Flow";
  const themeAccent = normalizeThemeAccent(order.theme_accent);

  const subtotalCents = items.reduce((sum, item) => sum + item.unit_price_cents * item.quantity, 0);
  const whatsapp = { companyWhatsapp: order.company_whatsapp, numberFormatted: numFormatted };
  const adjustUrl = buildQuoteAdjustWhatsAppUrl(whatsapp);
  const approvedUrl = buildQuoteApprovedWhatsAppUrl({ ...whatsapp, approvedBy: order.client_approved_by });

  let pixData = null;
  if (shouldShowPixForOrder(order, order.status)) {
    try {
      pixData = generatePixQr(
        {
          key: order.pix_key,
          name: order.pix_name || order.company_name || "LOJA",
          city: order.pix_city || "BRASIL",
          amountCents: Number(order.total_cents || 0),
          txid: `PED${numFormatted}`,
        },
        { ariaLabel: `QR Code Pix do pedido ${numFormatted}` },
      );
    } catch {
      pixData = null;
    }
  }

  return (
    <div className="gf-pub-page" data-accent={themeAccent}>
      {isQuote && <QuoteViewBeacon token={cleanToken} />}
      <main className="gf-pub-shell">
        {/* Cabeçalho da Empresa + Pedido */}
        <header className="gf-pub-header">
          <div className="gf-pub-brand">
            {logoSrc ? (
              <img src={logoSrc} alt={companyDisplay} className="gf-pub-logo" width={44} height={44} />
            ) : (
              <span className="gf-pub-initial" aria-hidden="true">
                {companyDisplay.charAt(0).toUpperCase()}
              </span>
            )}
            <div>
              <span className="gf-pub-company">{companyDisplay}</span>
              <div className="gf-pub-title-row">
                <h1>
                  {docLabel} #{numFormatted}
                </h1>
                <span className={`badge ${status.cls}`}>{status.label}</span>
              </div>
              <p className="gf-pub-meta">
                {order.client_name} · {formatDateTime(order.created_at)}
                {isQuote &&
                  ` · ${expired ? "validade vencida em" : "válido até"} ${formatIsoDateBr(quoteValidUntil(order))}`}
              </p>
            </div>
          </div>

          <a
            href={`/p/${cleanToken}/pdf?modelo=${pdfModel}`}
            target="_blank"
            rel="noreferrer"
            className="btn"
          >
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
            Baixar PDF
          </a>
        </header>

        {approved && (
          <section className="gf-pub-approved" role="status">
            <div>
              <strong>Orçamento aprovado</strong>
              <p>
                {order.client_approved_by ? `Por ${order.client_approved_by} em ` : "Em "}
                {formatDateTime(order.client_approved_at)}.
                {isQuote && ` ${companyDisplay} vai confirmar o pedido com você.`}
              </p>
            </div>
            {isQuote && approvedUrl && (
              <a className="btn" href={approvedUrl} target="_blank" rel="noreferrer">
                Avisar no WhatsApp
              </a>
            )}
          </section>
        )}

        {isQuote && expired && (
          <p className="alert" style={{ marginBottom: 0 }}>
            A validade deste orçamento venceu em {formatIsoDateBr(quoteValidUntil(order))}. Peça uma
            atualização a {companyDisplay} para aprovar.
          </p>
        )}

        {isQuote && !approved && !expired && (
          <section className="gf-pub-approve-card" aria-label="Aprovação do orçamento">
            <div>
              <strong>Tudo certo com este orçamento?</strong>
              <p>
                Total de {brl(order.total_cents)}, válido até {formatIsoDateBr(quoteValidUntil(order))}.
              </p>
            </div>
            <ApproveQuoteForm
              token={cleanToken}
              defaultName={order.client_name ?? ""}
              adjustUrl={adjustUrl}
            />
          </section>
        )}

        {/* Pagamento via Pix (quando habilitado para o status atual) */}
        {pixData && (
          <section className="gf-pub-card" aria-label="Pagamento via Pix">
            <div className="gf-pub-card-head">
              <h2>Pagar via Pix</h2>
              <span className="badge badge-ok">QR Code oficial</span>
            </div>

            <div className="gf-pub-pix-body">
              <div className="gf-pub-qr">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox={`0 0 ${pixData.svgParts.viewSize} ${pixData.svgParts.viewSize}`}
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label={pixData.svgParts.ariaLabel}
                >
                  <rect
                    width={pixData.svgParts.viewSize}
                    height={pixData.svgParts.viewSize}
                    fill={pixData.svgParts.lightColor}
                  />
                  <path d={pixData.svgParts.pathData} fill={pixData.svgParts.darkColor} />
                </svg>
              </div>

              <div className="gf-pub-pix-info">
                <div>
                  <span className="muted small">Valor do pagamento</span>
                  <div className="gf-pub-pix-amount">{brl(order.total_cents)}</div>
                </div>

                <div className="gf-pub-pix-kv">
                  <span>
                    <strong className="muted">Recebedor:</strong>{" "}
                    {normalizePixText(order.pix_name || order.company_name, 25, "LOJA")} ·{" "}
                    {normalizePixText(order.pix_city, 15, "BRASIL")}
                  </span>
                  <span>
                    <strong className="muted">Chave Pix:</strong>{" "}
                    <span className="mono">{order.pix_key}</span>
                  </span>
                </div>

                <div>
                  <span className="muted small" style={{ display: "block", marginBottom: 4 }}>
                    Pix Copia e Cola
                  </span>
                  <div className="gf-pub-pix-code">{pixData.payload}</div>
                </div>

                <CopyPixButton payload={pixData.payload} />
              </div>
            </div>
          </section>
        )}

        {/* Resumo dos itens */}
        <section className="gf-pub-card" aria-label="Itens do pedido">
          <div className="gf-pub-card-head">
            <h2>Itens</h2>
            <span className="muted small">
              {items.length === 1 ? "1 item" : `${items.length} itens`}
            </span>
          </div>

          <div className="gf-pub-table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Produto</th>
                  <th className="right">Qtd</th>
                  <th className="right">Unitário</th>
                  <th className="right">Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.description}</strong>
                    </td>
                    <td className="right muted">
                      {item.quantity} {item.unit}
                    </td>
                    <td className="right muted">{brl(item.unit_price_cents)}</td>
                    <td className="right strong">{brl(item.unit_price_cents * item.quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="gf-pub-extras">
            <div>
              <dt>Subtotal</dt>
              <dd>{brl(subtotalCents)}</dd>
            </div>
            {Number(order.frete_cents) > 0 && (
              <div>
                <dt>Frete</dt>
                <dd>{brl(order.frete_cents)}</dd>
              </div>
            )}
            {Number(order.servicos_cents) > 0 && (
              <div>
                <dt>Serviços adicionais</dt>
                <dd>{brl(order.servicos_cents)}</dd>
              </div>
            )}
            <div>
              <dt>Condição de pagamento</dt>
              <dd className="gf-pub-terms">{paymentTermsSummary(order.payment_terms, order.total_cents)}</dd>
            </div>
          </dl>
          {order.observacoes && (
            <p className="gf-pub-notes">
              <strong>Observações:</strong> {order.observacoes}
            </p>
          )}

          <div className="gf-pub-total-bar">
            <span>Total</span>
            <strong>{brl(order.total_cents)}</strong>
          </div>
        </section>

        <footer className="gf-pub-foot">
          Documento gerado por {companyDisplay} via Gumô Flow
        </footer>
      </main>
    </div>
  );
}
