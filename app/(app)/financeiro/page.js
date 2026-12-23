import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { brl, formatDate, orderNumber } from "@/lib/format";
import { formatIsoDateBr, todayInSaoPaulo } from "@/lib/order-commercial";
import {
  installmentBucket,
  normalizeReceivableFilter,
  paymentTermsLabel,
  RECEIVABLE_FILTERS,
} from "@/lib/payment-terms";
import { listReceivables } from "@/lib/receivables";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import ConfirmButton from "../usuarios/confirm-button";
import { markPaid, undoPaid } from "./actions";

export const metadata = { title: "Financeiro — Gumô Flow" };

const BUCKET_BADGE = {
  pago: { label: "Pago", cls: "badge-ok" },
  atrasado: { label: "Atrasada", cls: "badge-off" },
  hoje: { label: "Vence hoje", cls: "badge-warn" },
  pendente: { label: "A vencer", cls: "badge-quote" },
};

const EMPTY = {
  pendentes: "Nenhuma parcela em aberto. Tudo recebido!",
  hoje: "Nada vence hoje.",
  atrasadas: "Nenhuma parcela atrasada.",
  pagas: "Nenhum recebimento registrado ainda.",
};

export default async function FinancePage({ searchParams }) {
  const user = await requireUser();
  const [company, params] = await Promise.all([requireCompany(user.id), searchParams]);
  const access = await getCompanyAccess(user, company.id);
  if (!can(access, "financeiro")) redirect("/pedidos");

  const filter = normalizeReceivableFilter(params?.filtro);
  const today = todayInSaoPaulo();
  const db = await getDB();
  const { rows, summary } = await listReceivables(db, { companyId: company.id, filter, today });

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Financeiro</h1>
          <p className="muted">Recebíveis de {company.name || "sua empresa"}: parcelas dos pedidos confirmados.</p>
        </div>
      </div>

      {params?.ok === "pago" && (
        <p className="ok">Parcela marcada como paga. Se foi engano, desfaça na lista Pagas.</p>
      )}
      {params?.ok === "desfeito" && <p className="ok">Pagamento desfeito.</p>}
      {params?.ok === "erro" && <p className="alert">A parcela mudou ou não existe mais. Confira a lista.</p>}

      <section className="gf-kpi-grid gf-kpi-grid-4" aria-label="Resumo de recebíveis">
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">A receber</span>
          </div>
          <div className="gf-kpi-value mono">{brl(summary.pendentes.cents)}</div>
          <div className="gf-kpi-meta">
            {summary.pendentes.count === 1 ? "1 parcela em aberto" : `${summary.pendentes.count} parcelas em aberto`}
          </div>
        </div>
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Vencendo hoje</span>
          </div>
          <div className="gf-kpi-value mono">{brl(summary.hoje.cents)}</div>
          <div className="gf-kpi-meta">{formatIsoDateBr(today)}</div>
        </div>
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Atrasadas</span>
          </div>
          <div className={`gf-kpi-value mono${summary.atrasadas.count > 0 ? " gf-kpi-late" : ""}`}>
            {brl(summary.atrasadas.cents)}
          </div>
          <div className="gf-kpi-meta">
            {summary.atrasadas.count === 0
              ? "Nenhuma em atraso"
              : summary.atrasadas.count === 1
                ? "1 parcela vencida"
                : `${summary.atrasadas.count} parcelas vencidas`}
          </div>
        </div>
        <div className="gf-kpi-card">
          <div className="gf-kpi-top">
            <span className="gf-kpi-label">Recebido</span>
          </div>
          <div className="gf-kpi-value mono">{brl(summary.pagas.cents)}</div>
          <div className="gf-kpi-meta">
            {summary.pagas.count === 1 ? "1 parcela paga" : `${summary.pagas.count} parcelas pagas`}
          </div>
        </div>
      </section>

      <div className="gf-toolbar">
        <div className="gf-filter-track" role="tablist" aria-label="Filtrar recebíveis">
          {RECEIVABLE_FILTERS.map((item) => {
            const active = item.key === filter;
            const count = summary[item.key]?.count ?? 0;
            return (
              <Link
                key={item.key}
                href={item.key === "pendentes" ? "/financeiro" : `/financeiro?filtro=${item.key}`}
                role="tab"
                aria-selected={active}
                className={`gf-pill${active ? " is-active" : ""}${count === 0 && !active ? " is-zero" : ""}`}
              >
                {item.label} <span className="gf-pill-count">{count}</span>
              </Link>
            );
          })}
        </div>
      </div>

      <section className="gf-table-card">
        {rows.length === 0 ? (
          <p className="muted small gf-table-empty">{EMPTY[filter]}</p>
        ) : (
          <div className="gf-table-scroll">
            <table className="table gf-receivables">
              <thead>
                <tr>
                  <th>Vencimento</th>
                  <th>Cliente</th>
                  <th>Pedido</th>
                  <th className="right">Valor</th>
                  <th>Situação</th>
                  <th className="right" aria-label="Ação" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const bucket = installmentBucket(row, today);
                  const badge = BUCKET_BADGE[bucket];
                  return (
                    <tr key={row.id}>
                      <td className="mono">{formatIsoDateBr(row.vencimento)}</td>
                      <td>
                        <strong>{row.client_name}</strong>
                      </td>
                      <td>
                        <Link href={`/pedidos/${row.pedido_id}`} className="gf-inline-link">
                          #{orderNumber(row.order_number)}
                        </Link>
                        <span className="muted small">
                          {" "}
                          · {row.numero_parcela}/{row.total_parcelas} · {paymentTermsLabel(row.payment_terms)}
                        </span>
                      </td>
                      <td className="right gf-total-cell mono">{brl(row.valor_cents)}</td>
                      <td>
                        <span className={`badge ${badge.cls}`}>{badge.label}</span>
                        {bucket === "pago" && row.paid_at && (
                          <span className="muted small"> em {formatDate(row.paid_at)}</span>
                        )}
                      </td>
                      <td className="right">
                        {bucket === "pago" ? (
                          <ConfirmButton
                            action={undoPaid}
                            message="Desfazer este pagamento? A parcela volta para as contas em aberto."
                            fields={{ parcelaId: row.id, orderId: row.pedido_id, filtro: filter }}
                            label="Desfazer"
                            pendingLabel="Desfazendo…"
                            className="btn btn-sm"
                          />
                        ) : (
                          <form action={markPaid}>
                            <input type="hidden" name="parcelaId" value={row.id} />
                            <input type="hidden" name="orderId" value={row.pedido_id} />
                            <input type="hidden" name="filtro" value={filter} />
                            <button type="submit" className="btn btn-sm">
                              Marcar como pago
                            </button>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
