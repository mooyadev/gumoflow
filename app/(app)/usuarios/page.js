import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { deleteLogin } from "./actions";
import DeleteLoginButton from "./delete-login-button";
import { EmailInvitePanel } from "./email-invite-controls";

export const metadata = { title: "Usuários — Gumô Flow" };

const ERRORS = {
  dono: "Este login é o seu ou o do dono. Ele não pode ser apagado.",
  sumiu: "Este login não existe mais. Atualize a página.",
  compartilhada:
    "Este login é dono de uma empresa usada por outra pessoa. Apague o acesso da outra pessoa antes.",
  confirmacao: "Nada foi apagado: digite o e-mail exato do login para confirmar a exclusão.",
};

const OKS = {
  excluido: "Login apagado.",
};

export default async function UsersPage({ searchParams }) {
  const user = await requireUser();
  if (!user.isOwner) redirect("/pedidos");

  const params = await searchParams;
  const error = ERRORS[params?.erro];
  const ok = OKS[params?.ok];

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
                             WHERE m.company_id = c.id AND m.user_id = u.id AND m.active = 1)) AS companies,
            (SELECT COUNT(*) FROM companies c WHERE c.user_id = u.id) AS owned
       FROM users u
      ORDER BY u.id`,
  );

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Usuários</h1>
          <p className="muted">
            {users.length} {users.length === 1 ? "login" : "logins"}
          </p>
        </div>
      </div>

      {error && <p className="alert">{error}</p>}
      {ok && <p className="ok">{ok}</p>}

      <section className="card">
        <h2>Novo acesso</h2>
        <p className="muted small">
          A pessoa recebe por e-mail um link seguro, válido por 48 horas, para criar a própria
          senha. Escolha uma empresa nova ou uma empresa que já existe, para uma segunda pessoa
          da mesma loja.
        </p>

        <EmailInvitePanel companies={companies} defaultOpen />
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
                <DeleteLoginButton
                  action={deleteLogin}
                  id={item.id}
                  email={item.email}
                  warning={
                    item.owned > 0
                      ? "Os clientes, o catálogo, os pedidos e o histórico da Gumô IA das empresas deste login também serão apagados. Baixe o backup da empresa antes, se precisar. Esta ação não pode ser desfeita."
                      : "A pessoa perde o acesso à empresa compartilhada. Nenhum dado da empresa é apagado."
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
