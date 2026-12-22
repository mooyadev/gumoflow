import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { brl, formatDate, orderNumber } from "@/lib/format";
import {
  contactedLabel,
  countInactiveClients,
  INACTIVE_LIST_LIMIT,
  INACTIVE_WINDOWS,
  loadInactiveClients,
  parseInactiveParams,
} from "@/lib/inactive-clients";
import { repeatErrorMessage } from "@/lib/order-repeat";
import { buildReactivationWhatsAppUrl } from "@/lib/whatsapp";
import RepeatButton from "../../pedidos/repeat-button";
import ReactivateLink from "../reactivate-link";

export const metadata = { title: "Clientes sem comprar — Gumô Flow" };

const SORTS = [
  { key: "dias", label: "Mais dias sem comprar" },
  { key: "valor", label: "Maior último pedido" },
];

export default async function InactiveClientsPage({ searchParams }) {
  const user = await requireUser();
  const [company, params] = await Promise.all([requireCompany(user.id), searchParams]);
  const { days, sort } = parseInactiveParams(params);
  const error = repeatErrorMessage(params?.erro);

  const db = await getDB();
  const [clients, counts] = await Promise.all([
    loadInactiveClients(db, { companyId: company.id, days, sort }),
    countInactiveClients(db, { companyId: company.id }),
  ]);
  const hrefFor = (next) => {
    const view = { dias: days, ordem: sort, ...next };
    return `/clientes/inativos?dias=${view.dias}&ordem=${view.ordem}`;
  };

  return (
    <>
      <Link href="/clientes" className="back">
        ← Clientes
      </Link>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Clientes sem comprar</h1>
          <p className="muted">
            Quem já comprou de {company.name || "sua empresa"} e está há {days} dias ou mais sem um
            pedido novo.
          </p>
        </div>
      </div>

      {error && <p className="alert">{error}</p>}

      <div className="gf-toolbar">
        <nav className="gf-filter-track" aria-label="Dias sem comprar">
          {INACTIVE_WINDOWS.map((window) => (
            <Link
              key={window}
              href={hrefFor({ dias: window })}
              className={`gf-pill${window === days ? " is-active" : ""}`}
              aria-current={window === days ? "page" : undefined}
            >
              {window} dias <span className="gf-pill-count">{counts[window]}</span>
            </Link>
          ))}
        </nav>
        <nav className="gf-filter-track" aria-label="Ordenar por">
          {SORTS.map((option) => (
            <Link
              key={option.key}
              href={hrefFor({ ordem: option.key })}
              className={`gf-pill${option.key === sort ? " is-active" : ""}`}
              aria-current={option.key === sort ? "page" : undefined}
            >
              {option.label}
            </Link>
          ))}
        </nav>
      </div>

      {counts[days] > clients.length && (
        <p className="muted small">
          Mostrando os {INACTIVE_LIST_LIMIT} primeiros de {counts[days]} clientes.
        </p>
      )}

      {clients.length === 0 ? (
        <div className="card empty">
          <h2>Ninguém parado há {days} dias</h2>
          <p className="muted">
            Clientes com pedido aprovado aparecem aqui quando ficam {days} dias sem comprar.
          </p>
        </div>
      ) : (
        <div className="gf-client-grid">
          {clients.map((client) => {
            const contacted = contactedLabel(client.lastContactedAt);
            const whatsappUrl = buildReactivationWhatsAppUrl({
              clientName: client.name,
              clientPhone: client.phone,
              companyName: company.name,
            });
            return (
              <article key={client.id} className="gf-item-card gf-client-card">
                <div className="gf-client-top">
                  <div>
                    <h3 className="gf-item-title">
                      <Link href={`/clientes/${client.id}`} className="gf-client-name">
                        {client.name}
                      </Link>
                    </h3>
                    {contacted && (
                      <span className="gf-client-sub">
                        <span className="badge badge-plain">{contacted}</span>
                      </span>
                    )}
                  </div>
                  <span className="badge badge-warn">{client.daysInactive} dias</span>
                </div>

                <div className="gf-client-details">
                  <div className="gf-detail-line">
                    <span className="gf-detail-key">Último pedido</span>
                    <span>
                      <Link href={`/pedidos/${client.lastOrderId}`} className="gf-inline-link">
                        #{orderNumber(client.lastOrderNumber)}
                      </Link>{" "}
                      · {formatDate(client.lastOrderAt)}
                    </span>
                  </div>
                  <div className="gf-detail-line">
                    <span className="gf-detail-key">Valor</span>
                    <span className="mono">{brl(client.lastOrderCents)}</span>
                  </div>
                  <div className="gf-detail-line">
                    <span className="gf-detail-key">Pedidos</span>
                    <span className="mono">{client.ordersCount}</span>
                  </div>
                  <div className="gf-detail-line">
                    <span className="gf-detail-key">Ticket médio</span>
                    <span className="mono">{brl(client.avgTicketCents)}</span>
                  </div>
                </div>

                <div className="gf-inactive-actions">
                  {whatsappUrl ? (
                    <ReactivateLink clientId={client.id} href={whatsappUrl} />
                  ) : (
                    <Link href={`/clientes/${client.id}`} className="btn btn-sm">
                      Cadastrar telefone
                    </Link>
                  )}
                  <RepeatButton
                    fields={{ clientId: client.id, origem: "radar", dias: days, ordem: sort }}
                    label="Repetir último pedido"
                    className="btn btn-sm btn-primary"
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
