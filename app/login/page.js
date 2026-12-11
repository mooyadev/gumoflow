import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { login } from "./actions";

export const metadata = { title: "Entrar — Gumô Flow" };

export default async function LoginPage({ searchParams }) {
  if (await getUser()) redirect("/pedidos");

  const params = await searchParams;
  const error = params?.erro === "1";
  const changed = params?.ok === "senha";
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
          <h1>Entrar</h1>
          <p className="muted">Acesse com a conta da equipe.</p>

          {error && <p className="alert">E-mail ou senha incorretos.</p>}
          {changed && <p className="ok">Senha alterada. Entre com a nova senha.</p>}

          <form action={login} className="stack">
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
              <span>Senha</span>
              <input
                type="password"
                name="password"
                placeholder="Sua senha"
                autoComplete="current-password"
                required
              />
            </label>
            <button type="submit" className="btn btn-primary btn-block">
              Entrar
            </button>
          </form>

          <p className="muted small" style={{ marginTop: 16 }}>
            <Link href="/recuperar">Esqueci a senha</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
