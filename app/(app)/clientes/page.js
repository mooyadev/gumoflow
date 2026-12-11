import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getCompanyRole } from "@/lib/roles";
import { all } from "@/lib/db";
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
};

export default async function ClientsPage({ searchParams }) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const role = await getCompanyRole(user, company.id);
  const canManage = role === "dono";
  const params = await searchParams;
  const query = String(params?.q ?? "").trim();
  const ok = MESSAGES[params?.ok];
  const error = ERRORS[params?.erro];

  const like = `%${query}%`;
  const clients = await all(
    `SELECT c.*, COUNT(o.id) AS orders
       FROM clients c
       LEFT JOIN orders o ON o.client_id = c.id AND o.company_id = c.company_id
      WHERE c.company_id = ?
        AND (c.name LIKE ? OR c.phone LIKE ? OR c.document LIKE ? OR c.address LIKE ?)
      GROUP BY c.id
      ORDER BY c.active DESC, c.name`,
    [company.id, like, like, like, like],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Clientes</h1>
          <p className="muted">
            {clients.length} clientes no cadastro ·{" "}
            {clients.filter((client) => client.active === 1).length} ativos
          </p>
        </div>
        <Link href="/importar?tipo=clientes" className="btn">
          Importar planilha
        </Link>
      </div>

      {ok && <p className="ok">{ok}</p>}
      {error && <p className="alert">{error}</p>}

      <form className="search-box" action="/clientes" method="get">
        <input
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Buscar por nome, telefone, documento ou endereço"
          aria-label="Buscar cliente"
        />
        <button type="submit" className="btn">
          Buscar
        </button>
      </form>

      <details className="card new-product">
        <summary>+ Novo cliente</summary>
        <form action={createClient} className="form-grid">
          <label className="field span-2">
            <span>Nome</span>
            <input name="name" required placeholder="Ex.: Maria Souza" />
          </label>
          <label className="field">
            <span>Telefone</span>
            <input name="phone" inputMode="tel" placeholder="(11) 99999-0000" />
          </label>
          <label className="field">
            <span>CPF/CNPJ</span>
            <input name="document" inputMode="numeric" placeholder="000.000.000-00" />
          </label>
          <label className="field span-all">
            <span>Endereço</span>
            <input name="address" placeholder="Rua, número, bairro, cidade" />
          </label>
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
        </div>
      ) : (
        <div className="client-grid">
          {clients.map((client) => (
            <article key={client.id} className="card">
              <div className="row-between">
                <h3>{client.name}</h3>
                <span className="row-actions">
                  {client.active !== 1 && <span className="badge badge-warn">Inativo</span>}
                  <span className="badge badge-plain">
                    {client.orders} {client.orders === 1 ? "pedido" : "pedidos"}
                  </span>
                </span>
              </div>
              <div>
                <p className="muted small">
                  {client.phone || "Sem telefone"} · {client.document || "Sem documento"}
                </p>
                {client.address && <p className="muted small">{client.address}</p>}
              </div>

              <details className="manage">
                <summary>Editar</summary>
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
                  <label className="field">
                    <span>CPF/CNPJ</span>
                    <input name="document" inputMode="numeric" defaultValue={client.document ?? ""} />
                  </label>
                  <label className="field span-all">
                    <span>Endereço</span>
                    <input name="address" defaultValue={client.address ?? ""} />
                  </label>
                  <div className="span-all">
                    <button type="submit" className="btn btn-primary btn-sm">
                      Salvar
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
          ))}
        </div>
      )}
    </>
  );
}
