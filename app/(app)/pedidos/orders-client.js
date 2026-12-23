"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { buildOrderListSearch, RADAR_FILTERS } from "@/lib/orders-list";
import { changeStatus } from "./actions";
import { RadarBadge } from "./radar-badge";
import { CloseIcon } from "@/components/icons";

const NEXT_ACTION_LABEL = {
  aprovado: "Aprovar",
  separacao: "Separar",
  enviado: "Enviar",
  entregue: "Entregar",
};

function formatBRLParts(cents) {
  const value = (Number(cents || 0) / 100).toFixed(2);
  const [intPart, decPart] = value.split(".");
  return `${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${decPart}`;
}

function formatBRL(cents) {
  return `R$ ${formatBRLParts(cents)}`;
}

function getInitials(name) {
  return String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
}

function AdvanceSubmitButton({ nextKey, nextLabel }) {
  const { pending } = useFormStatus();
  const actionText = NEXT_ACTION_LABEL[nextKey] ?? nextLabel;
  const title =
    nextKey === "separacao"
      ? "Avançar para Separação (baixa de estoque)"
      : `Avançar para ${nextLabel}`;

  return (
    <button
      type="submit"
      className="gf-act-btn gf-act-advance"
      disabled={pending}
      title={title}
      aria-label={title}
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points="9 18 15 12 9 6" />
      </svg>
      {pending ? "…" : actionText}
    </button>
  );
}

function AdvanceStatusForm({ orderId, nextKey, nextLabel, returnQuery = "" }) {
  return (
    <form action={changeStatus} className="gf-inline-form">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="status" value={nextKey} />
      <input type="hidden" name="returnTo" value="/pedidos" />
      <input type="hidden" name="returnQuery" value={returnQuery} />
      <AdvanceSubmitButton nextKey={nextKey} nextLabel={nextLabel} />
    </form>
  );
}

function WhatsAppIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function PdfIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

const SEARCH_DEBOUNCE_MS = 350;

// Sem permissão de faturamento o servidor não manda os valores: o card mostra a contagem.
function KpiValue({ cents, count }) {
  if (cents === undefined) return <span>{count}</span>;
  return (
    <>
      <span className="gf-kpi-currency">R$</span>
      <span>{formatBRLParts(cents)}</span>
    </>
  );
}

export function OrdersClient({
  orders,
  statusList,
  filter = "todos",
  query = "",
  page = 1,
  pageCount = 1,
  total = 0,
  pageSize = 50,
  counts = {},
  kpis = { orcCents: 0, orcCount: 0, aprCents: 0, aprCount: 0, totCents: 0, totCount: 0 },
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [draft, setDraft] = useState(query);
  const lastPushed = useRef(query);

  // Mantém o campo alinhado com a URL (voltar/avançar do navegador).
  useEffect(() => {
    setDraft(query);
    lastPushed.current = query;
  }, [query]);

  const statusMap = useMemo(() => {
    const m = {};
    for (const st of statusList) m[st.key] = st;
    return m;
  }, [statusList]);

  const hrefFor = (next) =>
    `/pedidos${buildOrderListSearch({ status: filter, q: query, page: 1, ...next })}`;

  function navigate(next, { replace = false } = {}) {
    const href = hrefFor(next);
    startTransition(() => {
      if (replace) router.replace(href, { scroll: false });
      else router.push(href, { scroll: false });
    });
  }

  // Busca no servidor com debounce; cada busca volta para a página 1.
  useEffect(() => {
    const term = draft.trim();
    if (term === lastPushed.current.trim()) return undefined;
    const timer = setTimeout(() => {
      lastPushed.current = term;
      navigate({ q: term, page: 1 }, { replace: true });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const returnQuery = buildOrderListSearch({ status: filter, q: query, page });
  const exportHref = `/pedidos/exportar${buildOrderListSearch({ status: filter, q: query, page: 1 })}`;
  const filtered = orders;
  const hasFilters = filter !== "todos" || Boolean(query);
  const firstShown = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastShown = Math.min(total, page * pageSize);

  return (
    <>
      {/* KPI Summary Strip */}
      <section className="gf-kpi-grid" aria-label="Resumo financeiro">
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Em orçamento</span>
            <span className="gf-kpi-icon is-blue" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <KpiValue cents={kpis.orcCents} count={kpis.orcCount} />
          </div>
          <div className="gf-kpi-meta">
            {kpis.orcCount === 1 ? "1 aguardando aprovação" : `${kpis.orcCount} aguardando aprovação`}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Aprovados / Em fluxo</span>
            <span className="gf-kpi-icon is-green" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <KpiValue cents={kpis.aprCents} count={kpis.aprCount} />
          </div>
          <div className="gf-kpi-meta">
            {kpis.aprCount === 1 ? "1 confirmado" : `${kpis.aprCount} confirmados`}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Total em carteira</span>
            <span className="gf-kpi-icon is-slate" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <KpiValue cents={kpis.totCents} count={kpis.totCount} />
          </div>
          <div className="gf-kpi-meta">
            {kpis.totCount === 1 ? "1 pedido ativo" : `${kpis.totCount} pedidos ativos`}
          </div>
        </div>
      </section>

      {/* Toolbar: Trilha de Filtros + Busca */}
      <div className="gf-toolbar">
        <div className="gf-filter-track" role="tablist" aria-label="Filtrar pedidos por status">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "todos"}
            className={`gf-pill${filter === "todos" ? " is-active" : ""}`}
            onClick={() => navigate({ status: "todos", page: 1 })}
          >
            Todos <span className="gf-pill-count">{counts.todos ?? 0}</span>
          </button>

          {[
            ...statusList,
            ...Object.entries(RADAR_FILTERS).map(([key, { label }]) => ({ key, label })),
          ].map((st) => {
            const cnt = counts[st.key] ?? 0;
            const isActive = filter === st.key;
            const isZero = !isActive && cnt === 0;
            return (
              <button
                key={st.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`gf-pill${isActive ? " is-active" : ""}${isZero ? " is-zero" : ""}`}
                onClick={() => navigate({ status: st.key, page: 1 })}
              >
                {st.label} <span className="gf-pill-count">{cnt}</span>
              </button>
            );
          })}
        </div>

        <div className="gf-search-wrap">
          <svg
            className="gf-search-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            type="search"
            className="gf-search-input"
            placeholder="Buscar cliente ou #0001"
            aria-label="Buscar pedidos"
            value={draft}
            maxLength={80}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                lastPushed.current = draft.trim();
                navigate({ q: draft.trim(), page: 1 }, { replace: true });
              }
            }}
          />
          {draft && (
            <button
              type="button"
              className="gf-search-clear"
              aria-label="Limpar busca"
              onClick={() => setDraft("")}
            >
              <CloseIcon />
            </button>
          )}
        </div>

        <a
          href={exportHref}
          className="btn gf-export-btn"
          download
          title="Baixar em CSV os pedidos deste filtro e busca (todas as páginas)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          Exportar CSV
        </a>
      </div>

      {/* Lista / Tabela */}
      {filtered.length === 0 ? (
        <div className="card empty">
          <h2>{!hasFilters ? "Nenhum pedido ainda" : "Nenhum pedido encontrado"}</h2>
          <p className="muted">
            {!hasFilters
              ? "Crie o primeiro orçamento para começar."
              : "Tente outro filtro ou limpe a busca para ver todos os registros."}
          </p>
          {!hasFilters ? (
            <Link href="/pedidos/novo" className="btn btn-primary">
              + Novo orçamento
            </Link>
          ) : (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setDraft("");
                lastPushed.current = "";
                navigate({ status: "todos", q: "", page: 1 });
              }}
            >
              Limpar filtros
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="gf-table-card only-desktop">
            <div className="gf-table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: "88px" }}>Nº</th>
                    <th>Cliente</th>
                    <th style={{ width: "120px" }}>Data</th>
                    <th style={{ width: "136px" }}>Status</th>
                    <th className="right" style={{ width: "136px" }}>Total</th>
                    <th className="right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => {
                    const st = statusMap[row.status] || { label: row.status, cls: "" };
                    const nextSt = row.nextStatusKey ? statusMap[row.nextStatusKey] : null;
                    const pdfModel = row.status === "orcamento" ? "orcamento" : "pedido";
                    const itemText = row.itemsCount === 1 ? "1 item" : `${row.itemsCount} itens`;
                    return (
                      <tr key={row.id}>
                        <td className="mono muted">#{row.numberFormatted}</td>
                        <td>
                          <div className="gf-client-cell">
                            <span className="gf-client-av" aria-hidden="true">
                              {getInitials(row.clientName)}
                            </span>
                            <div>
                              <Link href={`/pedidos/${row.id}`} className="gf-client-name">
                                {row.clientName}
                              </Link>
                              <span className="gf-client-sub">{itemText}</span>
                            </div>
                          </div>
                        </td>
                        <td className="muted mono">{row.dateFormatted}</td>
                        <td>
                          <div className="gf-status-stack">
                            <span className={`badge ${st.cls}`}>{st.label}</span>
                            <RadarBadge {...row.radar} />
                            {row.isCatalogo && (
                              <span className="badge gf-badge-catalogo" title="Pedido feito pelo catálogo online">
                                Catálogo online
                              </span>
                            )}
                            {row.staleDays >= 3 && (
                              <span
                                className="gf-stale-badge"
                                title={`Orçamento sem aprovação há ${row.staleDays} dias`}
                              >
                                Parado há {row.staleDays} dias
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="right gf-total-cell">{formatBRL(row.totalCents)}</td>
                        <td className="right">
                          <div className="gf-row-actions">
                            {nextSt && (
                              <AdvanceStatusForm
                                orderId={row.id}
                                nextKey={row.nextStatusKey}
                                nextLabel={nextSt.label}
                                returnQuery={returnQuery}
                              />
                            )}
                            <a
                              href={row.whatsappUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="gf-act-btn gf-act-wa"
                              title={
                                row.hasPhone
                                  ? "Enviar no WhatsApp do cliente"
                                  : "Abrir WhatsApp para escolher o contato"
                              }
                            >
                              <WhatsAppIcon />
                              WhatsApp
                            </a>
                            <a
                              href={`/pedidos/${row.id}/pdf?modelo=${pdfModel}`}
                              target="_blank"
                              rel="noreferrer"
                              className="gf-act-btn"
                              title="Abrir PDF"
                            >
                              <PdfIcon />
                              PDF
                            </a>
                            <Link href={`/pedidos/${row.id}`} className="gf-act-open">
                              Abrir
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="m9 18 6-6-6-6" />
                              </svg>
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="only-mobile list">
            {filtered.map((row) => {
              const st = statusMap[row.status] || { label: row.status, cls: "" };
              const nextSt = row.nextStatusKey ? statusMap[row.nextStatusKey] : null;
              const pdfModel = row.status === "orcamento" ? "orcamento" : "pedido";
              return (
                <article key={row.id} className="card row-card gf-mobile-order-card">
                  <Link href={`/pedidos/${row.id}`} className="gf-mobile-order-main">
                    <div className="row-between">
                      <span className="mono muted">#{row.numberFormatted}</span>
                      <div className="gf-mobile-badges">
                        <RadarBadge {...row.radar} />
                        {row.isCatalogo && (
                          <span className="badge gf-badge-catalogo">Catálogo online</span>
                        )}
                        {row.staleDays >= 3 && (
                          <span className="gf-stale-badge">Parado há {row.staleDays} dias</span>
                        )}
                        <span className={`badge ${st.cls}`}>{st.label}</span>
                      </div>
                    </div>
                    <div className="row-between">
                      <strong>{row.clientName}</strong>
                      <span className="gf-total-cell">{formatBRL(row.totalCents)}</span>
                    </div>
                    <span className="muted small">
                      {row.dateFormatted} · {row.itemsCount === 1 ? "1 item" : `${row.itemsCount} itens`}
                    </span>
                  </Link>

                  <div className="gf-mobile-order-actions">
                    <a
                      href={`/pedidos/${row.id}/pdf?modelo=${pdfModel}`}
                      target="_blank"
                      rel="noreferrer"
                      className="gf-act-btn"
                      title="Abrir PDF"
                    >
                      <PdfIcon />
                      PDF
                    </a>
                    <a
                      href={row.whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="gf-act-btn gf-act-wa"
                      title={
                        row.hasPhone
                          ? "Enviar no WhatsApp do cliente"
                          : "Abrir WhatsApp para escolher o contato"
                      }
                    >
                      <WhatsAppIcon />
                      WhatsApp
                    </a>
                    {nextSt && (
                      <AdvanceStatusForm
                        orderId={row.id}
                        nextKey={row.nextStatusKey}
                        nextLabel={nextSt.label}
                        returnQuery={returnQuery}
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {total > 0 && (
        <nav className="gf-pager" aria-label="Paginação de pedidos" aria-busy={isPending}>
          <span className="muted small gf-pager-info">
            {firstShown}–{lastShown} de {total} {total === 1 ? "pedido" : "pedidos"}
          </span>
          {pageCount > 1 && (
            <div className="gf-pager-links">
              {page > 1 ? (
                <Link href={hrefFor({ page: page - 1 })} className="btn btn-sm" scroll={false}>
                  ← Anterior
                </Link>
              ) : (
                <span className="btn btn-sm is-disabled" aria-disabled="true">
                  ← Anterior
                </span>
              )}
              <span className="muted small">
                Página {page} de {pageCount}
              </span>
              {page < pageCount ? (
                <Link href={hrefFor({ page: page + 1 })} className="btn btn-sm" scroll={false}>
                  Próxima →
                </Link>
              ) : (
                <span className="btn btn-sm is-disabled" aria-disabled="true">
                  Próxima →
                </span>
              )}
            </div>
          )}
        </nav>
      )}
    </>
  );
}
