"use client";

import { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { changeStatus } from "./actions";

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

function AdvanceStatusForm({ orderId, nextKey, nextLabel }) {
  return (
    <form action={changeStatus} className="gf-inline-form">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="status" value={nextKey} />
      <input type="hidden" name="returnTo" value="/pedidos" />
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

export function OrdersClient({ orders, statusList, initialFilter = "todos" }) {
  const [filter, setFilter] = useState(initialFilter);
  const [query, setQuery] = useState("");

  const statusMap = useMemo(() => {
    const m = {};
    for (const st of statusList) m[st.key] = st;
    return m;
  }, [statusList]);

  const counts = useMemo(() => {
    const c = { todos: orders.length };
    for (const st of statusList) c[st.key] = 0;
    for (const o of orders) {
      if (c[o.status] !== undefined) c[o.status] += 1;
    }
    return c;
  }, [orders, statusList]);

  const kpis = useMemo(() => {
    let orcCents = 0;
    let orcCount = 0;
    let aprCents = 0;
    let aprCount = 0;
    let totCents = 0;
    let totCount = 0;

    for (const o of orders) {
      if (o.status === "orcamento") {
        orcCents += o.totalCents;
        orcCount += 1;
      } else if (["aprovado", "separacao", "enviado", "entregue"].includes(o.status)) {
        aprCents += o.totalCents;
        aprCount += 1;
      }
      if (o.status !== "cancelado") {
        totCents += o.totalCents;
        totCount += 1;
      }
    }

    return { orcCents, orcCount, aprCents, aprCount, totCents, totCount };
  }, [orders]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((o) => {
      const matchStatus = filter === "todos" || o.status === filter;
      const matchQuery =
        !q ||
        o.clientName.toLowerCase().includes(q) ||
        `#${o.numberFormatted}`.toLowerCase().includes(q) ||
        o.numberFormatted.toLowerCase().includes(q);
      return matchStatus && matchQuery;
    });
  }, [orders, filter, query]);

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
            <span className="gf-kpi-currency">R$</span>
            <span>{formatBRLParts(kpis.orcCents)}</span>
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
            <span className="gf-kpi-currency">R$</span>
            <span>{formatBRLParts(kpis.aprCents)}</span>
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
            <span className="gf-kpi-currency">R$</span>
            <span>{formatBRLParts(kpis.totCents)}</span>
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
            onClick={() => setFilter("todos")}
          >
            Todos <span className="gf-pill-count">{counts.todos}</span>
          </button>

          {statusList.map((st) => {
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
                onClick={() => setFilter(st.key)}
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
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="gf-search-clear"
              aria-label="Limpar busca"
              onClick={() => setQuery("")}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Lista / Tabela */}
      {filtered.length === 0 ? (
        <div className="card empty">
          <h2>{orders.length === 0 ? "Nenhum pedido ainda" : "Nenhum pedido encontrado"}</h2>
          <p className="muted">
            {orders.length === 0
              ? "Crie o primeiro orçamento para começar."
              : "Tente outro filtro ou limpe a busca para ver todos os registros."}
          </p>
          {orders.length === 0 ? (
            <Link href="/pedidos/novo" className="btn btn-primary">
              + Novo orçamento
            </Link>
          ) : (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setFilter("todos");
                setQuery("");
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
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
