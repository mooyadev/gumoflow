import Link from "next/link";
import { redirect } from "next/navigation";
import { acceptInvite } from "@/app/(app)/usuarios/actions";
import { getUser } from "@/lib/auth";
import { get } from "@/lib/db";

export const metadata = { title: "Convite — Gumô Flow" };

const ERRORS = {
  curta: "A senha precisa ter pelo menos 8 caracteres.",
  usado: "Este convite já foi usado. Entre com o seu e-mail e a sua senha.",
  empresa: "A empresa deste convite não existe mais. Peça um convite novo.",
};

export default async function InvitePage({ params, searchParams }) {
  if (await getUser()) redirect("/pedidos");

  const { token } = await params;
  const query = await searchParams;
  const error = ERRORS[query?.erro];

  const invite = await get(
    `SELECT i.email, i.name, i.company_name, i.company_id, i.used_at, i.created_at,
            c.name AS target_company
       FROM invites i
       LEFT JOIN companies c ON c.id = i.company_id
      WHERE i.token = ?`,
    [String(token ?? "")],
  );

  const expired = invite && new Date(`${invite.created_at}Z`).getTime() < Date.now() - 30 * 864e5;

  if (!invite || invite.used_at || expired) {
    return (
      <div className="auth">
        <div className="auth-card">
          <aside className="auth-brand">
            <div className="brand">
              <img src="/brand/gumo-simbolo-flow.svg" alt="" className="logo" width={46} height={46} />
              <span className="brand-text">
                <strong className="brand-name">Gumô</strong>
                <span className="brand-product">Flow</span>
              </span>
            </div>
          </aside>

          <div className="auth-body">
            <h1>Convite inválido</h1>
            <p className="muted">Este link venceu ou já foi usado.</p>
            <p className="muted small">Peça um convite novo para quem te enviou o link.</p>
            <p className="small">
              <Link href="/login">Ir para a entrada</Link>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth">
      <div className="auth-card">
        <aside className="auth-brand">
          <div className="brand">
            <img src="/brand/gumo-simbolo-flow.svg" alt="" className="logo" width={46} height={46} />
            <span className="brand-text">
              <strong className="brand-name">Gumô</strong>
              <span className="brand-product">Flow</span>
            </span>
          </div>
        </aside>

        <div className="auth-body">
          <h1>Criar acesso</h1>
          <p className="muted">
            O login será <strong>{invite.email}</strong>.
          </p>

          {error && <p className="alert">{error}</p>}

          <form action={acceptInvite} className="stack">
            <input type="hidden" name="token" value={token} />

            <label className="field">
              <span>Seu nome</span>
              <input name="name" defaultValue={invite.name ?? ""} placeholder="Seu nome" maxLength={80} required autoFocus />
            </label>

            {invite.company_id ? (
              <p className="muted small">
                Você vai entrar na empresa <strong>{invite.target_company || invite.company_name}</strong>.
                Ela já tem catálogo, clientes e pedidos.
              </p>
            ) : (
              <label className="field">
                <span>Nome da empresa</span>
                <input
                  name="company"
                  defaultValue={invite.company_name ?? ""}
                  placeholder="Nome da sua empresa"
                  maxLength={80}
                  required
                />
              </label>
            )}

            <label className="field">
              <span>Nova senha (mínimo 8 caracteres)</span>
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                minLength={8}
                required
              />
            </label>

            <button type="submit" className="btn btn-primary btn-block">
              Criar meu acesso
            </button>
          </form>

          <p className="muted small" style={{ marginTop: 16 }}>
            Já tem conta? <Link href="/login">Entrar</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
