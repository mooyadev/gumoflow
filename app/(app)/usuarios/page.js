import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { cancelInvite, createInvite, deleteLogin } from "./actions";
import ConfirmButton from "./confirm-button";
import CopyLink from "./copy-link";
import { EmailInvitePanel } from "./email-invite-controls";

export const metadata = { title: "Usuários — Gumô Flow" };

const ERRORS = {
  email: "Digite um e-mail válido.",
  existe: "Já existe um login com este e-mail.",
  pendente: "Já existe um convite pendente para este e-mail.",
  dono: "Este login é o seu ou o do dono. Ele não pode ser apagado.",
  sumiu: "Este login não existe mais. Atualize a página.",
  empresa: "Escolha uma empresa válida para o convite.",
  compartilhada:
    "Este login é dono de uma empresa usada por outra pessoa. Apague o acesso da outra pessoa antes.",
};

const OKS = {
  cancelado: "Convite cancelado. O link deixou de funcionar.",
  excluido: "Login apagado.",
};

export default async function UsersPage({ searchParams }) {
  const user = await requireUser();
  if (!user.isOwner) redirect("/pedidos");

  const params = await searchParams;
  const error = ERRORS[params?.erro];
  const ok = OKS[params?.ok];
  const created = params?.ok === "convite" ? String(params?.token ?? "") : "";

  const invites = await all(
    `SELECT i.token, i.email, i.name, i.company_id, i.created_at, i.used_at,
            COALESCE(NULLIF(i.company_name, ''), c.name) AS company_name,
            u.name AS owner_name
       FROM invites i
       LEFT JOIN companies c ON c.id = i.company_id
       LEFT JOIN users u ON u.id = i.created_by
      WHERE i.used_at IS NULL
         OR EXISTS (SELECT 1 FROM users x WHERE x.email = i.email)
      ORDER BY i.created_at DESC
      LIMIT 50`,
  );

  const companies = await all(
    `SELECT c.id, c.name, u.email
       FROM companies c
       JOIN users u ON u.id = c.user_id
      ORDER BY c.name, c.id`,
  );

  const users = await all(
    `SELECT u.id, u.name, u.email, u.is_owner, u.created_at,
            (SELECT COUNT(*) FROM companies c
              WHERE c.user_id = u.id
                 OR EXISTS (SELECT 1 FROM company_users m
                             WHERE m.company_id = c.id AND m.user_id = u.id)) AS companies,
            (SELECT COUNT(*) FROM companies c WHERE c.user_id = u.id) AS owned
       FROM users u
      ORDER BY u.id`,
  );

  const createdInvite = created ? invites.find((invite) => invite.token === created) : null;

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Usuários</h1>
          <p className="muted">
            {users.length} {users.length === 1 ? "login" : "logins"} · {invites.length}{" "}
            {invites.length === 1 ? "convite" : "convites"}
          </p>
        </div>
      </div>

      {error && <p className="alert">{error}</p>}
      {ok && <p className="ok">{ok}</p>}

      {createdInvite && (
        <section className="card">
          <h2>Convite criado</h2>
          <p className="muted small">
            Envie este link para {createdInvite.email}.{" "}
            {createdInvite.company_id
              ? `A pessoa cria a senha e entra na empresa ${createdInvite.company_name}.`
              : "A pessoa cria a senha e a empresa dela."}{" "}
            O link vale por 30 dias e só pode ser usado uma vez.
          </p>
          <CopyLink path={`/convite/${createdInvite.token}`} />
        </section>
      )}

      <section className="card">
        <h2>Novo cliente</h2>
        <p className="muted small">
          O convite cria um login novo. Escolha uma empresa nova ou uma empresa que já existe,
          para uma segunda pessoa da mesma loja.
        </p>

        <form action={createInvite} className="form-grid">
          <label className="field">
            <span>Nome da pessoa</span>
            <input name="name" placeholder="Ex.: Maria Souza" maxLength={80} />
          </label>
          <label className="field">
            <span>E-mail do login</span>
            <input
              type="email"
              name="email"
              placeholder="maria@loja.com"
              autoComplete="off"
              required
            />
          </label>
          <label className="field span-all">
            <span>Onde a pessoa vai entrar</span>
            <select name="companyId" defaultValue="">
              <option value="">Criar uma empresa nova</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name || "Sem nome"} · {company.email}
                </option>
              ))}
            </select>
          </label>
          <label className="field span-all">
            <span>Nome da empresa (só se for nova)</span>
            <input name="company" placeholder="Ex.: Casa do Verde Materiais" maxLength={80} />
          </label>
          <div className="span-all">
            <button type="submit" className="btn btn-primary">
              Criar convite
            </button>
          </div>
        </form>

        <EmailInvitePanel companies={companies} />
      </section>

      <section className="card">
        <h2>Convites</h2>
        {invites.length === 0 ? (
          <p className="muted small">Nenhum convite ainda.</p>
        ) : (
          invites.map((invite) => (
            <div key={invite.token} className="invite-row">
              <div className="row-between">
                <strong>{invite.name || invite.email}</strong>
                <span className="row-actions">
                  {invite.used_at ? (
                    <span className="badge badge-ok">Aceito</span>
                  ) : (
                    <>
                      <span className="badge badge-warn">Pendente</span>
                      <ConfirmButton
                        action={cancelInvite}
                        fields={{ token: invite.token }}
                        label="Cancelar"
                        pendingLabel="Cancelando…"
                        className="btn btn-sm btn-danger-ghost"
                        message={`Cancelar o convite de ${invite.email}? O link deixa de funcionar.`}
                      />
                    </>
                  )}
                </span>
              </div>
              <p className="muted small">
                {invite.email} · {invite.company_name || "Sem empresa definida"}
              </p>
              {!invite.used_at && <CopyLink path={`/convite/${invite.token}`} />}
            </div>
          ))
        )}
      </section>

      <section className="card">
        <h2>Logins</h2>
        <p className="muted small">
          Por segurança, links de senha não são gerados para logins existentes. Para trocar a
          senha, a pessoa usa &ldquo;Esqueci minha senha&rdquo; na tela de login.
        </p>
        {users.map((item) => (
          <div key={item.id} className="user-row">
            <strong>{item.name}</strong>
            <span className="muted small">{item.email}</span>
            <span className="muted small">
              {item.companies} {item.companies === 1 ? "empresa" : "empresas"}
            </span>
            <span className="row-actions">
              {item.id === user.id && <span className="badge badge-plain">Você</span>}
              {item.is_owner && item.id !== user.id && (
                <span className="badge badge-plain">Dono</span>
              )}
              {item.id !== user.id && !item.is_owner && (
                <ConfirmButton
                  action={deleteLogin}
                  fields={{ id: item.id }}
                  label="Apagar"
                  className="btn btn-sm btn-danger-ghost"
                  message={
                    item.owned > 0
                      ? `Apagar o login de ${item.email}? Os clientes, o catálogo e os pedidos das empresas dele também serão apagados. Esta ação não pode ser desfeita.`
                      : `Apagar o login de ${item.email}? A pessoa perde o acesso à empresa compartilhada. Nenhum dado é apagado.`
                  }
                />
              )}
            </span>
          </div>
        ))}
      </section>
    </>
  );
}
