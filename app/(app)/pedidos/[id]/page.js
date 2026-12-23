import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, get, getDB } from "@/lib/db";
import { brl, formatDate, formatDateTime, formatRelativeTime, orderNumber } from "@/lib/format";
import { photoUrl } from "@/lib/photo";
import { priceSourceLabel } from "@/lib/pricing";
import { quoteRadarState } from "@/lib/quote-radar";
import { nextStatus, STATUS } from "@/lib/status";
import { SHARE_LINK_ACTIVE_SQL, SHARE_LINK_TTL_DAYS } from "@/lib/share-link";
import { buildOrderWhatsAppUrl, buildStoreWhatsAppUrl } from "@/lib/whatsapp";
import ConfirmButton from "../../usuarios/confirm-button";
import CopyLink from "../../usuarios/copy-link";
import {
  buildCommercialMessage,
  buildWhatsAppLink,
  formatIsoDateBr,
  isQuoteExpired,
  quoteValidUntil,
} from "@/lib/order-commercial";
import { parseRepeatNotice, repeatErrorMessage } from "@/lib/order-repeat";
import { RadarBadge } from "../radar-badge";
import RepeatButton from "../repeat-button";
import RepeatNotice from "../repeat-notice";
import ShareActions from "./share-actions";
import { commissionCents, installmentBucket, paymentTermsSummary } from "@/lib/payment-terms";
import { loadOrderInstallments } from "@/lib/receivables";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { markPaid, undoPaid } from "../../financeiro/actions";
import {
  changeStatus,
  convertToOrder,
  createShareLink,
  duplicateOrder,
  regenerateShareLink,
  revokeShareLink,
} from "../actions";

export const metadata = { title: "Pedido — Gumô Flow" };

export default async function OrderPage({ params, searchParams }) {
  const { id } = await params;
  const { erro, ok } = await searchParams;
  const orderId = Number(id);
  if (!Number.isInteger(orderId)) notFound();

  const user = await requireUser();
  const company = await requireCompany(user.id);

  const order = await get(
    `SELECT o.*, c.name AS client_name, c.phone AS client_phone,
            c.document AS client_document, c.address AS client_address,
            (o.share_token IS NOT NULL AND ${SHARE_LINK_ACTIVE_SQL}) AS share_active,
            cp.nome AS catalogo_nome, cp.whatsapp AS catalogo_whatsapp,
            src.number AS repeated_from_number
       FROM orders o
       JOIN clients c ON c.id = o.client_id
       LEFT JOIN catalogo_pedidos cp ON cp.order_id = o.id
       LEFT JOIN orders src ON src.id = o.repeated_from_order_id AND src.company_id = o.company_id
      WHERE o.id = ? AND o.company_id = ?`,
    [orderId, company.id],
  );

  if (!order) notFound();

  const items = await all(
    `SELECT i.*, p.image_url,
            EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = i.product_id) AS has_image
       FROM order_items i
       LEFT JOIN products p ON p.id = i.product_id
      WHERE i.order_id = ?
      ORDER BY i.id`,
    [orderId],
  );
  const movements = await all(
    `SELECT m.id, m.delta, m.reason, m.created_at, p.name AS product, u.name AS author
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       LEFT JOIN users u ON u.id = m.created_by
      WHERE m.order_id = ?
      ORDER BY m.id DESC`,
    [orderId],
  );

  const [installments, access] = await Promise.all([
    loadOrderInstallments(await getDB(), { companyId: company.id, orderId }),
    getCompanyAccess(user, company.id),
  ]);
  const canFinance = can(access, "financeiro");
  const commission = commissionCents({
    totalCents: order.total_cents,
    freteCents: order.frete_cents,
    servicosCents: order.servicos_cents,
    comissaoPct: order.comissao_pct,
  });

  const next = nextStatus(order.status);
  const status = STATUS[order.status];
  const canCancel = !["entregue", "cancelado"].includes(order.status);
  const canEdit = ["orcamento", "aprovado"].includes(order.status);

  // Link público interativo para o cliente ver o pedido, baixar PDF, aprovar e pagar via Pix.
  // Link revogado (token apagado) ou expirado não é mostrado nem vai no WhatsApp.
  const shareActive = Boolean(order.share_token) && Number(order.share_active) === 1;
  const shareExpired = Boolean(order.share_token) && !shareActive;
  const sharePath = shareActive ? `/p/${order.share_token}` : null;
  const requestHeaders = await headers();
  const proto = requestHeaders.get("x-forwarded-proto") ?? "https";
  const host = requestHeaders.get("host") ?? "";
  const origin = host ? `${proto}://${host}` : "";
  const isQuote = order.status === "orcamento";
  const radar = {
    state: quoteRadarState({ ...order, has_share: order.share_token ? 1 : 0 }),
    viewCount: Number(order.view_count || 0),
    lastViewed: formatRelativeTime(order.last_viewed_at),
  };
  // O aviso de "Repetir pedido" acompanha o orçamento até ele virar pedido.
  const repeatNotice = isQuote && order.repeated_from_number ? parseRepeatNotice(order.repeat_notice) : null;
  const repeatError = repeatErrorMessage(erro);
  const isCatalogo = order.origin === "catalogo_online";
  const validUntil = quoteValidUntil(order);
  const expired = isQuoteExpired(order);
  const commercialMessage = buildCommercialMessage({
    clientName: order.client_name,
    companyName: company.name,
    status: order.status,
    number: order.number,
    itemCount: items.length,
    totalCents: order.total_cents,
    validUntil,
    shareUrl: shareActive && origin ? `${origin}${sharePath}` : "",
  });
  const commercialWhatsappUrl = buildWhatsAppLink(order.client_phone, commercialMessage);
  const pdfModel = isQuote ? "orcamento" : "pedido";
  const whatsappUrl = buildOrderWhatsAppUrl({
    clientName: order.client_name,
    clientPhone: order.client_phone,
    numberFormatted: orderNumber(order.number),
    status: order.status,
    totalCents: order.total_cents,
    shareToken: shareActive ? order.share_token : "",
    origin,
  });

  return (
    <>
      <Link href="/pedidos" className="back">
        ← Pedidos
      </Link>

      <div className="page-head">
        <div>
          <div className="title-row">
            <h1>
              {isQuote ? "Orçamento" : "Pedido"} #{orderNumber(order.number)}
            </h1>
            <span className={`badge ${status.cls}`}>{status.label}</span>
            <RadarBadge {...radar} />
            {isCatalogo && (
              <span className="badge gf-badge-catalogo" title="Originado pelo catálogo online">
                Catálogo online
              </span>
            )}
          </div>
          <p className="muted">
            {order.client_name} · criado em {formatDateTime(order.created_at)}
            {isQuote && (
              <span className={`gf-validity${expired ? " is-expired" : ""}`}>
                {expired ? `Validade vencida em ${formatIsoDateBr(validUntil)}` : `Válido até ${formatIsoDateBr(validUntil)}`}
              </span>
            )}
          </p>
        </div>

        <div className="actions gf-order-actions">
          <ShareActions
            pdfUrl={`/pedidos/${order.id}/pdf?modelo=${pdfModel}`}
            fileName={`${pdfModel}-${orderNumber(order.number)}.pdf`}
            title={`${isQuote ? "Orçamento" : "Pedido"} nº ${orderNumber(order.number)}`}
            message={commercialMessage}
            whatsappUrl={commercialWhatsappUrl}
          />
          <div className="gf-share-group" role="group" aria-label="Gerenciar documento">
            {canEdit && (
              <Link href={`/pedidos/${order.id}/editar`} className="btn">
                Editar
              </Link>
            )}
            <form action={duplicateOrder}>
              <input type="hidden" name="id" value={order.id} />
              <button type="submit" className="btn" title="Copia os itens com os mesmos preços deste documento">
                Duplicar
              </button>
            </form>
            <RepeatButton fields={{ orderId: order.id }} />
          </div>
          {isQuote && !order.client_approved_at &&
            (expired ? (
              <ConfirmButton
                action={convertToOrder}
                fields={{ orderId: order.id }}
                label="Converter em Pedido"
                pendingLabel="Convertendo…"
                className="btn btn-primary gf-convert-btn"
                message={`A validade deste orçamento venceu em ${formatIsoDateBr(validUntil)}. Converter em pedido mesmo assim? Os preços ficam como estão no orçamento.`}
              />
            ) : (
              <ConfirmButton
                action={convertToOrder}
                fields={{ orderId: order.id }}
                label="Converter em Pedido"
                pendingLabel="Convertendo…"
                className="btn btn-primary gf-convert-btn"
                message={`Converter o orçamento #${orderNumber(order.number)} em pedido? O estoque é conferido agora e baixado na separação.`}
              />
            ))}
        </div>
      </div>

      {repeatError && <p className="alert">{repeatError}</p>}

      {repeatNotice && (
        <RepeatNotice
          sourceId={order.repeated_from_order_id}
          sourceNumber={order.repeated_from_number}
          notice={repeatNotice}
        />
      )}

      {erro === "estoque" && (
        <p className="alert">
          Estoque insuficiente para separar este pedido. Ajuste o estoque no catálogo.
        </p>
      )}

      {erro === "estoque-conversao" && (
        <p className="alert">
          Não foi possível converter: falta estoque para pelo menos um item. Ajuste o estoque no
          catálogo ou as quantidades do orçamento. Nada foi alterado.
        </p>
      )}

      {ok === "convertido" && (
        <p className="ok">Orçamento convertido em pedido. A baixa de estoque acontece na separação.</p>
      )}

      {erro === "conflito" && (
        <p className="alert">
          Este pedido mudou de situação enquanto você enviava a ação (ou a mudança não é permitida
          nesta etapa). Nada foi alterado no estoque. Confira a situação atual abaixo.
        </p>
      )}

      {ok === "link-novo" && (
        <p className="ok">
          Novo link gerado, válido por {SHARE_LINK_TTL_DAYS} dias. O endereço anterior não funciona mais — envie este ao cliente.
        </p>
      )}

      {ok === "link-revogado" && (
        <p className="ok">
          Link revogado. Quem tinha o endereço não consegue mais ver, baixar nem aprovar o pedido.
        </p>
      )}

      {ok === "link" && (
        <p className="ok">
          Link criado, válido por {SHARE_LINK_TTL_DAYS} dias. O cliente acessa o pedido, baixa o PDF, aprova e paga via Pix sem login.
        </p>
      )}

      {ok === "duplicado" && (
        <p className="ok">
          Pedido duplicado como novo orçamento. Revise os itens ou envie ao cliente.
        </p>
      )}

      {order.client_approved_at && (
        <section className="gf-approval-card" aria-label="Aprovação do cliente">
          <div className="stack-tight">
            <strong>
              Aprovado{order.client_approved_by ? ` por ${order.client_approved_by}` : " pelo cliente"} em{" "}
              {formatDateTime(order.client_approved_at)}
            </strong>
            {order.client_approved_note && (
              <span className="gf-approval-note">“{order.client_approved_note}”</span>
            )}
            {isQuote && (
              <span className="small">
                Falta só confirmar: a conversão confere o estoque e gera as parcelas. Se você editar o
                orçamento, o cliente precisa aprovar de novo.
              </span>
            )}
          </div>
          {isQuote && (
            <form action={convertToOrder}>
              <input type="hidden" name="orderId" value={order.id} />
              <button type="submit" className="btn btn-primary gf-convert-btn">
                Converter em Pedido
              </button>
            </form>
          )}
        </section>
      )}

      <div className="order-grid">
        <section className="card">
          <h2>Itens</h2>

          <div className="table-wrap only-desktop">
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
                {items.map((item) => {
                  const src = photoUrl({ ...item, id: item.product_id });
                  return (
                  <tr key={item.id}>
                    <td>
                      <span className="item-cell">
                        {src ? (
                          <img className="thumb" src={src} alt="" loading="lazy" />
                        ) : (
                          <span className="thumb blank" aria-hidden="true" />
                        )}
                        {item.description}
                      </span>
                    </td>
                    <td className="right">
                      {item.quantity} {item.unit}
                    </td>
                    <td className="right muted">
                      {brl(item.unit_price_cents)}
                      {item.price_source && item.price_source !== "catalog" && (
                        <>
                          {" "}
                          <span className={`gf-price-badge is-${item.price_source}`}>
                            {priceSourceLabel(item.price_source)}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="right strong">{brl(item.unit_price_cents * item.quantity)}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="items only-mobile">
            {items.map((item) => {
              const src = photoUrl({ ...item, id: item.product_id });
              return (
              <div key={item.id} className="item">
                {src ? (
                  <img className="thumb item-thumb" src={src} alt="" loading="lazy" />
                ) : (
                  <span className="thumb item-thumb blank" aria-hidden="true" />
                )}
                <div className="item-main">
                  <strong>{item.description}</strong>
                  <span className="muted small">
                    {item.quantity} {item.unit} × {brl(item.unit_price_cents)}
                    {item.price_source && item.price_source !== "catalog" && (
                      <>
                        {" "}
                        <span className={`gf-price-badge is-${item.price_source}`}>
                          {priceSourceLabel(item.price_source)}
                        </span>
                      </>
                    )}
                  </span>
                </div>
                <div className="item-total">{brl(item.unit_price_cents * item.quantity)}</div>
              </div>
              );
            })}
          </div>

          {(Number(order.frete_cents) > 0 || Number(order.servicos_cents) > 0) && (
            <div className="gf-order-extras">
              {Number(order.frete_cents) > 0 && (
                <div className="summary-line">
                  <span className="muted">Frete</span>
                  <span className="mono">{brl(order.frete_cents)}</span>
                </div>
              )}
              {Number(order.servicos_cents) > 0 && (
                <div className="summary-line">
                  <span className="muted">Serviços adicionais</span>
                  <span className="mono">{brl(order.servicos_cents)}</span>
                </div>
              )}
            </div>
          )}
          {order.observacoes && (
            <p className="muted small gf-order-notes">
              <strong>Observações:</strong> {order.observacoes}
            </p>
          )}

          <div className="total-row">
            <span>Total</span>
            <strong>{brl(order.total_cents)}</strong>
          </div>
        </section>

        <aside className="card">
          <h2>Cliente</h2>
          <div className="stack-tight">
            <strong>{order.client_name}</strong>
            {order.client_document && <span className="muted small">CNPJ/CPF: {order.client_document}</span>}
            {order.client_phone && <span className="muted small">Telefone: {order.client_phone}</span>}
            {order.client_address && <span className="muted small">{order.client_address}</span>}
          </div>
          {isCatalogo && order.catalogo_nome && (
            <div className="gf-catalogo-buyer" style={{ marginTop: "0.75rem", padding: "0.5rem 0.75rem", background: "var(--claro)", borderRadius: "6px", borderLeft: "3px solid var(--azul-flow)" }}>
              <p className="muted small" style={{ margin: 0 }}>
                <strong>Comprador (catálogo online):</strong>{" "}
                {order.catalogo_nome}
                {order.catalogo_whatsapp && (
                  <>
                    {" · "}
                    <a
                      href={buildStoreWhatsAppUrl(order.catalogo_whatsapp)}
                      target="_blank"
                      rel="noreferrer"
                      className="gf-inline-link"
                    >
                      WhatsApp
                    </a>
                  </>
                )}
              </p>
            </div>
          )}

          <h2 className="mt">Pagamento</h2>
          <div className="stack-tight">
            <span className="small">{paymentTermsSummary(order.payment_terms, order.total_cents)}</span>
            {order.vendedor_nome && (
              <span className="muted small">
                Vendedor: {order.vendedor_nome}
                {canFinance && Number(order.comissao_pct) > 0
                  ? ` · comissão ${String(order.comissao_pct).replace(".", ",")}% (${brl(commission)})`
                  : ""}
              </span>
            )}
          </div>
          {installments.length > 0 ? (
            <ul className="gf-installments" aria-label="Parcelas">
              {installments.map((parcela) => {
                const bucket = installmentBucket(parcela);
                return (
                  <li key={parcela.id}>
                    <span>
                      <span className="mono">
                        {parcela.numero_parcela}/{installments.length} · {formatIsoDateBr(parcela.vencimento)} ·{" "}
                        {brl(parcela.valor_cents)}
                      </span>{" "}
                      {bucket === "pago" ? (
                        <span className="badge badge-ok">Pago</span>
                      ) : bucket === "atrasado" ? (
                        <span className="badge badge-off">Atrasada</span>
                      ) : bucket === "hoje" ? (
                        <span className="badge badge-warn">Vence hoje</span>
                      ) : null}
                    </span>
                    {canFinance && bucket === "pago" && (
                      <ConfirmButton
                        action={undoPaid}
                        message="Desfazer este pagamento? A parcela volta para as contas em aberto."
                        fields={{ parcelaId: parcela.id, orderId: order.id, returnTo: "pedido" }}
                        label="Desfazer"
                        pendingLabel="Desfazendo…"
                        className="btn btn-sm"
                      />
                    )}
                    {canFinance && bucket !== "pago" && (
                      <form action={markPaid}>
                        <input type="hidden" name="parcelaId" value={parcela.id} />
                        <input type="hidden" name="orderId" value={order.id} />
                        <input type="hidden" name="returnTo" value="pedido" />
                        <button type="submit" className="btn btn-sm">
                          Marcar como pago
                        </button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            isQuote && (
              <p className="muted small">As parcelas são geradas quando o pedido for confirmado.</p>
            )
          )}
          {ok === "parcela-paga" && <p className="ok small">Parcela marcada como paga.</p>}
          {ok === "parcela-desfeita" && <p className="ok small">Pagamento desfeito.</p>}
          {ok === "parcela-erro" && <p className="alert">A parcela mudou ou não existe mais. Confira a lista.</p>}

          <h2 className="mt">Situação</h2>

          {isQuote ? (
            <p className="muted small">
              {order.client_approved_at
                ? "O cliente já aprovou. Use "
                : "Orçamento aberto. Quando o cliente aprovar, use "}
              <strong>Converter em Pedido</strong> no topo.
            </p>
          ) : next ? (
            <form action={changeStatus} className="stack">
              <input type="hidden" name="orderId" value={order.id} />
              <input type="hidden" name="status" value={next} />
              <button type="submit" className="btn btn-primary btn-block">
                Marcar como {STATUS[next].label}
              </button>
              {next === "separacao" && (
                <p className="muted small">A baixa de estoque acontece nesta etapa.</p>
              )}
            </form>
          ) : (
            <p className="muted small">Este pedido não tem próxima etapa.</p>
          )}

          {canCancel && (
            <form action={changeStatus}>
              <input type="hidden" name="orderId" value={order.id} />
              <input type="hidden" name="status" value="cancelado" />
              <button type="submit" className="btn btn-ghost btn-block">
                Cancelar pedido
              </button>
            </form>
          )}

          <h2 className="mt">Enviar ao cliente</h2>
          {sharePath ? (
            <div className="stack">
              {isQuote && (
                <p className="small">
                  {radar.viewCount > 0
                    ? `Aberto ${radar.viewCount}x pelo cliente. Primeira vez em ${formatDateTime(order.viewed_at)}, última ${radar.lastViewed}.`
                    : "O cliente ainda não abriu este link. Você vê aqui quando ele abrir."}
                </p>
              )}
              <CopyLink path={sharePath} label="Link público do pedido" />
              <a className="btn btn-block" href={whatsappUrl} target="_blank" rel="noreferrer">
                Enviar link no WhatsApp
              </a>
              <a
                className="btn btn-block"
                href={sharePath}
                target="_blank"
                rel="noreferrer"
              >
                Abrir página pública
              </a>
              <p className="muted small">
                Quem tem o link vê os itens, baixa o PDF, aprova o orçamento e paga via Pix sem
                login. Válido até {formatDate(order.share_expires_at)}; depois disso, gere um novo.
              </p>
              <div className="gf-share-manage">
                <ConfirmButton
                  action={regenerateShareLink}
                  fields={{ id: order.id }}
                  label="Gerar novo link"
                  pendingLabel="Gerando…"
                  className="btn btn-sm btn-block"
                  message="Gerar um novo link? O endereço atual para de funcionar e precisa ser reenviado ao cliente."
                />
                <ConfirmButton
                  action={revokeShareLink}
                  fields={{ id: order.id }}
                  label="Revogar link"
                  pendingLabel="Revogando…"
                  className="btn btn-sm btn-block btn-danger-ghost"
                  message="Revogar o link público? Quem tem o endereço deixa de ver, baixar o PDF e aprovar este pedido."
                />
              </div>
            </div>
          ) : (
            <div className="stack">
              <form action={createShareLink} className="stack" style={{ marginTop: 0 }}>
                <input type="hidden" name="id" value={order.id} />
                {shareExpired ? (
                  <p className="muted small gf-share-expired" role="status">
                    O link público deste pedido expirou em {formatDate(order.share_expires_at)}. Gere
                    um novo para reenviar ao cliente.
                  </p>
                ) : (
                  <p className="muted small">
                    Cria um link público para mandar no WhatsApp (com resumo, PDF, aprovação e Pix),
                    válido por {SHARE_LINK_TTL_DAYS} dias.
                  </p>
                )}
                <button type="submit" className="btn btn-block">
                  {shareExpired ? "Gerar novo link" : "Criar link para WhatsApp"}
                </button>
              </form>
            </div>
          )}
        </aside>
      </div>

      {movements.length > 0 && (
        <section className="card mt">
          <h2>Movimentos de estoque deste pedido</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Produto</th>
                  <th>Motivo</th>
                  <th>Por</th>
                  <th className="right">Quantidade</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((movement) => (
                  <tr key={movement.id}>
                    <td className="muted">{formatDate(movement.created_at)}</td>
                    <td>{movement.product}</td>
                    <td className="muted">{movement.reason}</td>
                    <td className="muted">{movement.author ?? "—"}</td>
                    <td className={`right strong ${movement.delta > 0 ? "positive" : "negative"}`}>
                      {movement.delta > 0 ? `+${movement.delta}` : movement.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
