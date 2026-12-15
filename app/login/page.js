import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { login } from "./actions";
import { PasswordField } from "./password-field";

export const metadata = { title: "Entrar — Gumô Flow" };

export default async function LoginPage({ searchParams }) {
  if (await getUser()) redirect("/pedidos");

  const params = await searchParams;
  const error = params?.erro === "1";
  const changed = params?.ok === "senha";

  return (
    <div className="auth">
      <aside className="auth-hero">
        <img
          src="/logo-horizontal-claro.svg"
          alt="Gumô Flow"
          className="auth-hero-logo"
          width={149}
          height={36}
        />

        <div>
          <h2 className="auth-hero-title">Mais velocidade. Menos retrabalho.</h2>
          <p className="auth-hero-sub">
            Orçamentos, catálogo e pedidos em um só lugar — direto do celular.
          </p>
        </div>
      </aside>

      <div className="auth-panel">
        <div className="auth-form">
          <img
            src="/logo-horizontal-claro.svg"
            alt="Gumô Flow"
            className="auth-mobile-logo"
            width={149}
            height={36}
          />

          <p className="auth-eyebrow">Bem-vindo de volta</p>
          <h1 className="auth-title">Entre para vender com agilidade.</h1>
          <p className="auth-sub">Acesse sua conta e gerencie seus pedidos.</p>

          {error && <p className="alert">E-mail ou senha incorretos.</p>}
          {changed && <p className="ok">Senha alterada. Entre com a nova senha.</p>}

          <form action={login} className="auth-fields">
            <label className="field">
              <span>E-mail</span>
              <input
                type="email"
                name="email"
                placeholder="voce@empresa.com"
                autoComplete="email"
                required
                autoFocus
              />
            </label>

            <PasswordField />

            <p className="auth-forgot">
              <Link href="/recuperar">Esqueceu a senha?</Link>
            </p>

            <button type="submit" className="auth-submit">
              Entrar na minha conta →
            </button>
          </form>

          <p className="auth-help">
            Precisa de ajuda? <Link href="/recuperar">Fale com nosso time</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
