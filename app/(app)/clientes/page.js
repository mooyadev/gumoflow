import ClientDocumentField from "./client-document-field";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { all, getDB } from "@/lib/db";
import { countInactiveClients } from "@/lib/inactive-clients";
import { createClient, setClientActive, updateClient } from "./actions";
import ConfirmButton from "../usuarios/confirm-button";

export const metadata = { title: "Clientes — Gumô Flow" };

const MESSAGES = {
  cliente: "Cliente criado.",
  salvo: "Cliente atualizado.",
  desativado: "Cliente desativado. O histórico de pedidos continua igual.",
  reativado: "Cliente reativado.",
};

const ERRORS = {
  dados: "Preencha o nome do cliente.",
  dono: "Só o dono da empresa pode desativar um cliente.",
  desconto: "Desconto padrão inválido. Use um valor de 0 a 100%.",
};

function pctLabel(value) {
  return `${Number(value || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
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

function whatsappHref(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const full = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${full}`;
}

export default async function ClientsPage({ searchParams }) {
  const user = await requireUser();
  const [company, params] = await Promise.all([requireCompany(user.id), searchParams]);
  const query = String(params?.q ?? "").trim();
  const statusFilter =
    params?.filtro === "ativos" || params?.filtro === "inativos" ? params.filtro : "todos";
  const ok = MESSAGES[params?.ok];
  const error = ERRORS[params?.erro];

  const [access, stalled, allClients] = await Promise.all([
    getCompanyAccess(user, company.id),
    countInactiveClients(await getDB(), { companyId: company.id }),
    all(
      `SELECT c.*, COUNT(o.id) AS orders,
              (SELECT COUNT(*) FROM cliente_produto_precos r
                WHERE r.company_id = c.company_id AND r.cliente_id = c.id) AS price_rules
         FROM clients c
         LEFT JOIN orders o ON o.client_id = c.id AND o.company_id = c.company_id
        WHERE c.company_id = ?
        GROUP BY c.id
        ORDER BY c.active DESC, c.name`,
      [company.id],
    ),
  ]);
  const canPrice = can(access, "catalogo");
  const canManage = can(access, "configuracoes");

  const totalCount = allClients.length;
  const activeCount = allClients.filter((c) => c.active === 1).length;
  const inactiveCount = totalCount - activeCount;
  const withOrdersCount = allClients.filter((c) => Number(c.orders || 0) > 0).length;
  const totalOrdersCount = allClients.reduce((sum, c) => sum + Number(c.orders || 0), 0);

  const qLower = query.toLowerCase();
  const clients = allClients.filter((c) => {
    const matchStatus =
      statusFilter === "todos" ||
      (statusFilter === "ativos" && c.active === 1) ||
      (statusFilter === "inativos" && c.active !== 1);
    const matchQuery =
      !qLower ||
      String(c.name || "").toLowerCase().includes(qLower) ||
      String(c.phone || "").toLowerCase().includes(qLower) ||
      String(c.document || "").toLowerCase().includes(qLower) ||
      String(c.address || "").toLowerCase().includes(qLower);
    return matchStatus && matchQuery;
  });

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Clientes</h1>
          <p className="muted">
            Base de clientes e histórico comercial de {company.name || "sua empresa"}.
          </p>
        </div>
        <div className="gf-head-actions">
          <Link href="/importar?tipo=clientes" className="btn" aria-label="Importar planilha">
            <span>Importar<span className="gf-label-long"> planilha</span></span>
          </Link>
        </div>
      </div>

      {ok && <p className="ok">{ok}</p>}
      {error && <p className="alert">{error}</p>}

      {/* KPIs de Clientes */}
      <section className="gf-kpi-grid" aria-label="Resumo de clientes">
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Clientes ativos</span>
            <span className="gf-kpi-icon is-blue" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span>{activeCount}</span>
          </div>
          <div className="gf-kpi-meta">
            {inactiveCount === 0
              ? "Nenhum inativo"
              : `${inactiveCount} ${inactiveCount === 1 ? "inativo" : "inativos"} no arquivo`}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Clientes com pedidos</span>
            <span className="gf-kpi-icon is-green" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span>{withOrdersCount}</span>
          </div>
          <div className="gf-kpi-meta">
            {totalCount > 0
              ? `${Math.round((withOrdersCount / totalCount) * 100)}% da base já pediu`
              : "Cadastre o primeiro cliente"}
          </div>
        </div>

        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Pedidos vinculados</span>
            <span className="gf-kpi-icon is-slate" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            </span>
          </div>
          <div className="gf-kpi-value">
            <span>{totalOrdersCount}</span>
          </div>
          <div className="gf-kpi-meta">Histórico completo mantido</div>
        </div>
      </section>

      {/* Toolbar: Filtros + Busca */}
      <div className="gf-toolbar">
        <div className="gf-filter-track" role="tablist" aria-label="Filtrar clientes">
          <Link
            href={query ? `/clientes?q=${encodeURIComponent(query)}` : "/clientes"}
            className={`gf-pill${statusFilter === "todos" ? " is-active" : ""}`}
          >
            Todos <span className="gf-pill-count">{totalCount}</span>
          </Link>
          <Link
            href={
              query
                ? `/clientes?filtro=ativos&q=${encodeURIComponent(query)}`
                : "/clientes?filtro=ativos"
            }
            className={`gf-pill${statusFilter === "ativos" ? " is-active" : ""}${
              statusFilter !== "ativos" && activeCount === 0 ? " is-zero" : ""
            }`}
          >
            Ativos <span className="gf-pill-count">{activeCount}</span>
          </Link>
          <Link
            href={
              query
                ? `/clientes?filtro=inativos&q=${encodeURIComponent(query)}`
                : "/clientes?filtro=inativos"
            }
            className={`gf-pill${statusFilter === "inativos" ? " is-active" : ""}${
              statusFilter !== "inativos" && inactiveCount === 0 ? " is-zero" : ""
            }`}
          >
            Inativos <span className="gf-pill-count">{inactiveCount}</span>
          </Link>
          <Link
            href="/clientes/inativos"
            className={`gf-pill${stalled[30] === 0 ? " is-zero" : ""}`}
            title="Clientes ativos há 30 dias ou mais sem comprar"
          >
            Sem comprar <span className="gf-pill-count">{stalled[30]}</span>
          </Link>
        </div>

        <form className="gf-search-form" action="/clientes" method="get">
          {statusFilter !== "todos" && <input type="hidden" name="filtro" value={statusFilter} />}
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
              name="q"
              className="gf-search-input"
              defaultValue={query}
              placeholder="Nome, telefone, CPF"
              aria-label="Buscar cliente"
            />
          </div>
          <button type="submit" className="btn gf-search-btn">
            Buscar
          </button>
        </form>
      </div>

      <details className="gf-create-card">
        <summary className="gf-create-summary">
          <span className="gf-create-title">+ Novo cliente</span>
          <span className="gf-create-hint">Adicione contato, WhatsApp e endereço</span>
        </summary>
        <form action={createClient} className="form-grid gf-create-form">
          <label className="field span-2">
            <span>Nome</span>
            <input name="name" required placeholder="Ex.: Maria Souza" />
          </label>
          <label className="field">
            <span>Telefone / WhatsApp</span>
            <input name="phone" inputMode="tel" placeholder="(65) 99999-0000" />
          </label>
          <div className="field">
            <label htmlFor="novo-cliente-documento">CPF/CNPJ</label>
            <ClientDocumentField id="novo-cliente-documento" />
          </div>
          <label className="field span-all">
            <span>Endereço</span>
            <input name="address" placeholder="Rua, número, bairro, cidade" />
          </label>
          <details className="gf-secondary span-all">
            <summary>Dados fiscais e comerciais (opcional)</summary>
            <div className="form-grid">
              <label className="field">
                <span>Inscrição estadual</span>
                <input name="inscricao_estadual" maxLength={30} placeholder="Isento ou número" />
              </label>
              {canPrice && (
                <label className="field">
                  <span>Desconto padrão (%)</span>
                  <input name="default_discount_pct" inputMode="decimal" placeholder="0" />
                </label>
              )}
              <label className="field span-all">
                <span>Ponto de referência</span>
                <input name="ponto_referencia" maxLength={200} placeholder="Ex.: ao lado do posto" />
              </label>
            </div>
          </details>
          <div className="span-all">
            <button type="submit" className="btn btn-primary">
              Criar cliente
            </button>
          </div>
        </form>
      </details>

      {clients.length === 0 ? (
        <div className="card empty">
          <h2>Nenhum cliente encontrado</h2>
          <p className="muted">Tente outro termo ou cadastre um cliente novo.</p>
          {(query || statusFilter !== "todos") && (
            <Link href="/clientes" className="btn">
              Limpar filtros
            </Link>
          )}
        </div>
      ) : (
        <div className="gf-client-grid">
          {clients.map((client) => {
            const wa = whatsappHref(client.phone);
            const ordersCount = Number(client.orders || 0);
            return (
              <article key={client.id} className="gf-item-card gf-client-card">
                <div className="gf-client-top">
                  <div className="gf-client-cell">
                    <span className="gf-client-av" aria-hidden="true">
                      {getInitials(client.name)}
                    </span>
                    <div>
                      <h3 className="gf-item-title">{client.name}</h3>
                      <span className="gf-client-sub">
                        {ordersCount === 1 ? "1 pedido" : `${ordersCount} pedidos`}
                        {client.active !== 1 ? " · Inativo" : ""}
                      </span>
                      {(Number(client.default_discount_pct || 0) > 0 || Number(client.price_rules || 0) > 0) && (
                        <span className="gf-client-sub">
                          {Number(client.default_discount_pct || 0) > 0 && (
                            <span className="gf-price-badge is-client_default">
                              Desc. {pctLabel(client.default_discount_pct)}
                            </span>
                          )}{" "}
                          {Number(client.price_rules || 0) > 0 && (
                            <span className="gf-price-badge is-rule_fixed">
                              {Number(client.price_rules) === 1
                                ? "1 preço especial"
                                : `${client.price_rules} preços especiais`}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                  {wa && (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noreferrer"
                      className="gf-wa-btn"
                      title="Abrir conversa no WhatsApp"
                    >
                      WhatsApp
                    </a>
                  )}
                </div>

                <div className="gf-client-details">
                  <div className="gf-detail-line">
                    <span className="gf-detail-key">Telefone</span>
                    <span className="mono">{client.phone || "—"}</span>
                  </div>
                  <div className="gf-detail-line">
                    <span className="gf-detail-key">Documento</span>
                    <span className="mono">{client.document || "—"}</span>
                  </div>
                  {client.address && (
                    <div className="gf-detail-line">
                      <span className="gf-detail-key">Endereço</span>
                      <span>{client.address}</span>
                    </div>
                  )}
                </div>

                <Link href={`/clientes/${client.id}`} className="gf-link-btn small">
                  Ficha e preços especiais
                </Link>

                <details className="gf-manage">
                  <summary>Editar dados</summary>
                  <form action={updateClient} className="form-grid">
                    <input type="hidden" name="id" value={client.id} />
                    <label className="field span-all">
                      <span>Nome</span>
                      <input name="name" defaultValue={client.name} required />
                    </label>
                    <label className="field">
                      <span>Telefone</span>
                      <input name="phone" inputMode="tel" defaultValue={client.phone ?? ""} />
                    </label>
                    <div className="field">
                      <label htmlFor={`cliente-${client.id}-documento`}>CPF/CNPJ</label>
                      <ClientDocumentField
                        id={`cliente-${client.id}-documento`}
                        defaultValue={client.document ?? ""}
                      />
                    </div>
                    <label className="field span-all">
                      <span>Endereço</span>
                      <input name="address" defaultValue={client.address ?? ""} />
                    </label>
                    <details className="gf-secondary span-all">
                      <summary>Dados fiscais e comerciais</summary>
                      <div className="form-grid">
                        <label className="field">
                          <span>Inscrição estadual</span>
                          <input
                            name="inscricao_estadual"
                            maxLength={30}
                            defaultValue={client.inscricao_estadual ?? ""}
                          />
                        </label>
                        {canPrice && (
                          <label className="field">
                            <span>Desconto padrão (%)</span>
                            <input
                              name="default_discount_pct"
                              inputMode="decimal"
                              defaultValue={String(client.default_discount_pct ?? 0).replace(".", ",")}
                            />
                          </label>
                        )}
                        <label className="field span-all">
                          <span>Ponto de referência</span>
                          <input
                            name="ponto_referencia"
                            maxLength={200}
                            defaultValue={client.ponto_referencia ?? ""}
                          />
                        </label>
                      </div>
                    </details>
                    <div className="span-all">
                      <button type="submit" className="btn btn-primary btn-sm">
                        Salvar alterações
                      </button>
                    </div>
                  </form>
                  {canManage && client.active === 1 ? (
                    <ConfirmButton
                      action={setClientActive}
                      fields={{ id: client.id, active: "0" }}
                      label="Desativar cliente"
                      pendingLabel="Desativando…"
                      className="btn btn-sm btn-danger-ghost"
                      message={`Desativar ${client.name}? A pessoa não aparece mais em orçamentos novos. Os pedidos antigos continuam iguais.`}
                    />
                  ) : canManage ? (
                    <ConfirmButton
                      action={setClientActive}
                      fields={{ id: client.id, active: "1" }}
                      label="Reativar cliente"
                      pendingLabel="Reativando…"
                      className="btn btn-sm"
                      message={`Reativar ${client.name}? A pessoa volta a aparecer em orçamentos novos.`}
                    />
                  ) : null}
                </details>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
