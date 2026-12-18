import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { recoverPassword } from "./actions";

export const metadata = { title: "Recuperar senha — Gumô Flow" };

const ERRORS = {
  1: "E-mail ou código de recuperação incorretos.",
  curta: "A nova senha precisa ter pelo menos 8 caracteres.",
  rate_limit: "Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.",
};

export default async function RecoverPage({ searchParams }) {
  if (await getUser()) redirect("/pedidos");

  const params = await searchParams;
  const error = ERRORS[params?.erro];
  const email = typeof params?.email === "string" ? params.email : "";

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
          <h1>Recuperar senha</h1>
          <p className="muted">
            Use o código de recuperação da sua conta. Ele é criado em Conta, dentro do app.
          </p>

          {error && <p className="alert">{error}</p>}

          <form action={recoverPassword} className="stack">
            <label className="field">
              <span>E-mail</span>
              <input
                type="email"
                name="email"
                defaultValue={email}
                placeholder="voce@empresa.com"
                autoComplete="email"
                required
                autoFocus
              />
            </label>
            <label className="field">
              <span>Código de recuperação</span>
              <input
                name="code"
                placeholder="XXXX-XXXX-XXXX"
                autoComplete="one-time-code"
                spellCheck={false}
                required
              />
            </label>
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
              Trocar minha senha
            </button>
          </form>

          <p className="muted small" style={{ marginTop: 16 }}>
            Lembrou a senha? <Link href="/login">Voltar para a entrada</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
