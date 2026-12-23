import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, get, getDB } from "@/lib/db";
import { brl, formatDate, orderNumber } from "@/lib/format";
import { contactedLabel, loadLastValidOrder } from "@/lib/inactive-clients";
import { repeatErrorMessage } from "@/lib/order-repeat";
import { listClientPriceRules, resolveUnitPrice } from "@/lib/pricing";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import RepeatButton from "../../pedidos/repeat-button";
import ConfirmButton from "../../usuarios/confirm-button";
import ClientDocumentField from "../client-document-field";
import { removeClientPrice, saveClientPrice, updateClient } from "../actions";
import PriceRuleForm from "./price-rule-form";

export const metadata = { title: "Ficha do cliente — Gumô Flow" };

const MESSAGES = {
  salvo: "Dados do cliente atualizados.",
  regra: "Preço especial salvo. Vale para os próximos orçamentos deste cliente.",
  "regra-removida": "Preço especial removido. O produto volta à regra padrão do cliente.",
};

const ERRORS = {
  desconto: "Desconto padrão inválido. Use um valor de 0 a 100%.",
  "dono-preco": "Seu usuário não pode mudar preços. Peça ao dono para liberar em Equipe.",
  "regra-cliente": "Cliente não encontrado.",
  "regra-produto": "Escolha um produto do catálogo.",
  "regra-modo": "Escolha preço fixo ou desconto.",
  "regra-preco": "Informe um preço fixo válido.",
  "regra-desconto": "Informe um desconto entre 0,01% e 100%.",
};

function pctLabel(value) {
  return `${Number(value || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
}

export default async function ClientPage({ params, searchParams }) {
  const { id } = await params;
  const query = await searchParams;
  const clientId = Number(id);
  if (!Number.isInteger(clientId) || clientId <= 0) notFound();

  const user = await requireUser();
  const company = await requireCompany(user.id);
  const access = await getCompanyAccess(user, company.id);
  const canPrice = can(access, "catalogo");

  const client = await get("SELECT * FROM clients WHERE id = ? AND company_id = ?", [clientId, company.id]);
  if (!client) notFound();

  const db = await getDB();
  const [rules, lastOrder, products] = await Promise.all([
    listClientPriceRules(db, company.id, clientId),
    loadLastValidOrder(db, { companyId: company.id, clientId }),
    canPrice
      ? all(
          `SELECT p.id, p.name, p.code, p.sku, p.unit, p.price_cents,
                  EXISTS (SELECT 1 FROM cliente_produto_precos r
                           WHERE r.company_id = p.company_id AND r.cliente_id = ? AND r.produto_id = p.id) AS has_rule
             FROM products p
            WHERE p.company_id = ? AND p.active = 1
            ORDER BY p.name`,
          [clientId, company.id],
        )
      : Promise.resolve([]),
  ]);

  const defaultPct = Number(client.default_discount_pct || 0);
  const ok = MESSAGES[query?.ok];
  const error = ERRORS[query?.erro] || repeatErrorMessage(query?.erro);
  const contacted = contactedLabel(client.last_contacted_at);

  return (
    <>
      <Link href="/clientes" className="back">
        ← Clientes
      </Link>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>{client.name}</h1>
          <p className="muted">
            {client.active === 1 ? "Cliente ativo" : "Cliente inativo"}
            {defaultPct > 0 ? ` · desconto padrão ${pctLabel(defaultPct)}` : " · preço de catálogo"}
          </p>
        </div>
      </div>

      {ok && <p className="ok">{ok}</p>}
      {error && <p className="alert">{error}</p>}

      {lastOrder && (
        <section className="card stack" aria-labelledby="ultimo-pedido">
          <div>
            <h2 id="ultimo-pedido">Último pedido</h2>
            <p>
              <Link href={`/pedidos/${lastOrder.lastOrderId}`} className="gf-inline-link">
                #{orderNumber(lastOrder.lastOrderNumber)}
              </Link>{" "}
              · {formatDate(lastOrder.lastOrderAt)} · <span className="mono">{brl(lastOrder.lastOrderCents)}</span>
              {contacted && (
                <>
                  {" "}
                  <span className="badge badge-plain">{contacted}</span>
                </>
              )}
            </p>
            <p className="muted small">
              {lastOrder.ordersCount === 1 ? "1 pedido" : `${lastOrder.ordersCount} pedidos`} · ticket médio de{" "}
              {brl(lastOrder.avgTicketCents)}
            </p>
          </div>
          {client.active === 1 && (
            <RepeatButton
              fields={{ clientId: client.id }}
              label="Repetir último pedido"
              className="btn btn-primary btn-sm"
            />
          )}
        </section>
      )}

      <section className="card stack" aria-labelledby="precos-especiais">
        <div>
          <h2 id="precos-especiais">Preços Especiais</h2>
          <p className="muted small">
            Ordem de aplicação no orçamento: 1º preço especial do produto · 2º desconto padrão do
            cliente{defaultPct > 0 ? ` (${pctLabel(defaultPct)})` : ""} · 3º preço do catálogo.
          </p>
        </div>

        {canPrice && (
          <PriceRuleForm
            // Recria o formulário (limpa busca e valor) sempre que a tabela muda.
            key={rules.map((rule) => `${rule.id}:${rule.updated_at}`).join("|") || "vazio"}
            clientId={client.id}
            products={products}
            action={saveClientPrice}
          />
        )}

        {rules.length === 0 ? (
          <p className="empty-note">
            Nenhum preço especial. Os orçamentos usam{" "}
            {defaultPct > 0 ? `o desconto padrão de ${pctLabel(defaultPct)}` : "o preço do catálogo"}.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="gf-price-rules">
              <thead>
                <tr>
                  <th scope="col">Produto</th>
                  <th scope="col" className="right">Catálogo</th>
                  <th scope="col">Regra</th>
                  <th scope="col" className="right">Preço final</th>
                  {canPrice && <th scope="col"><span className="muted">Ações</span></th>}
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => {
                  const resolved = resolveUnitPrice({ basePriceCents: rule.price_cents, rule });
                  return (
                    <tr key={rule.id}>
                      <td>
                        <strong>{rule.name}</strong>
                        <br />
                        <small className="muted mono">
                          {rule.code}
                          {rule.active !== 1 ? " · inativo" : ""}
                        </small>
                      </td>
                      <td className="right mono muted">{brl(rule.price_cents)}</td>
                      <td>
                        {rule.pricing_mode === "fixed" ? (
                          <span className="gf-price-badge is-rule_fixed">Preço fixo</span>
                        ) : (
                          <span className="gf-price-badge is-rule_discount">
                            Desconto {pctLabel(rule.discount_pct)}
                          </span>
                        )}
                      </td>
                      <td className="right mono">
                        <strong>{brl(resolved.priceCents)}</strong>
                      </td>
                      {canPrice && (
                        <td className="right">
                          <ConfirmButton
                            action={removeClientPrice}
                            fields={{ clientId: client.id, productId: rule.produto_id }}
                            label="Remover"
                            pendingLabel="Removendo…"
                            className="btn btn-sm btn-danger-ghost"
                            message={`Remover o preço especial de ${rule.name} para ${client.name}? O catálogo não muda.`}
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card stack" aria-labelledby="dados-cliente">
        <h2 id="dados-cliente">Dados do cliente</h2>
        <form action={updateClient} className="form-grid">
          <input type="hidden" name="id" value={client.id} />
          <input type="hidden" name="returnTo" value="ficha" />
          <label className="field span-all">
            <span>Nome</span>
            <input name="name" defaultValue={client.name} required />
          </label>
          <label className="field">
            <span>Telefone</span>
            <input name="phone" inputMode="tel" defaultValue={client.phone ?? ""} />
          </label>
          <div className="field">
            <label htmlFor="ficha-documento">CPF/CNPJ</label>
            <ClientDocumentField id="ficha-documento" defaultValue={client.document ?? ""} />
          </div>
          <label className="field span-all">
            <span>Endereço</span>
            <input name="address" defaultValue={client.address ?? ""} />
          </label>
          {canPrice && (
            <label className="field">
              <span>Desconto padrão (%)</span>
              <input
                name="default_discount_pct"
                inputMode="decimal"
                className="mono"
                defaultValue={String(client.default_discount_pct ?? 0).replace(".", ",")}
                aria-describedby="ficha-desconto-ajuda"
              />
              <small id="ficha-desconto-ajuda" className="muted">
                Aplicado sobre o catálogo quando o produto não tem preço especial.
              </small>
            </label>
          )}
          <details className="gf-secondary span-all">
            <summary>Dados fiscais e de entrega</summary>
            <div className="form-grid">
              <label className="field">
                <span>Inscrição estadual</span>
                <input name="inscricao_estadual" maxLength={30} defaultValue={client.inscricao_estadual ?? ""} />
              </label>
              <label className="field span-all">
                <span>Ponto de referência</span>
                <input name="ponto_referencia" maxLength={200} defaultValue={client.ponto_referencia ?? ""} />
              </label>
            </div>
          </details>
          <div className="span-all">
            <button type="submit" className="btn btn-primary btn-sm">
              Salvar dados
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
