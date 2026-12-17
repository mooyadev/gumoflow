"use client";

import { useState } from "react";
import Link from "next/link";
import { FlowKineticStage, FlowTopBrandSvg } from "../login/flow-stage";
import "../login/login.css";

export function ForgotPasswordClient() {
  const [email, setEmail] = useState("");
  const [emailErr, setEmailErr] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmailErr("Digite um e-mail válido (ex.: nome@empresa.com.br).");
      return;
    }
    setEmailErr("");
    setSubmitting(true);

    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(data?.error || "Não foi possível enviar as instruções agora.");
      } else {
        setStatusMessage(
          data?.message || "Se este e-mail estiver cadastrado, enviamos as instruções.",
        );
      }
    } catch {
      setErrorMessage("Não foi possível conectar ao servidor. Tente novamente.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="gf-login-root">
      <main className="split-page">
        <FlowKineticStage />

        <section className="form-column" aria-labelledby="forgotTitle">
          <header className="top-brand-bar" aria-label="Gumô Flow">
            <FlowTopBrandSvg />
          </header>

          <div className="form-center">
            <div className="eyebrow-pill">
              <span className="eyebrow-dot" aria-hidden="true" />
              <span>Recuperação de acesso</span>
            </div>

            <h1 id="forgotTitle" className="auth-heading">
              Esqueci minha senha
            </h1>
            <p className="auth-subcopy">
              Informe o e-mail cadastrado na sua conta. Se ele estiver ativo, enviaremos um link
              seguro válido por 1 hora para definir uma nova senha.
            </p>

            {errorMessage && (
              <p className="gf-banner gf-banner--error" role="alert">
                {errorMessage}
              </p>
            )}
            {statusMessage && (
              <p className="gf-banner gf-banner--ok" role="status">
                {statusMessage}
              </p>
            )}

            <form onSubmit={handleSubmit} className="email-form" noValidate>
              <div className="field">
                <label htmlFor="forgotEmail" className="field-label">E-mail</label>
                <input
                  id="forgotEmail"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="voce@empresa.com.br"
                  className="field-input"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailErr) setEmailErr("");
                  }}
                  aria-invalid={Boolean(emailErr)}
                  aria-describedby="forgotEmailErr"
                  required
                />
                <p id="forgotEmailErr" className={`field-error${emailErr ? " is-visible" : ""}`} role="alert">
                  {emailErr}
                </p>
              </div>

              <button
                type="submit"
                className={`auth-btn auth-btn--primary${submitting ? " is-loading" : ""}`}
                disabled={submitting}
                aria-busy={submitting}
              >
                <span className="spinner" aria-hidden="true" />
                <span className="btn-label">
                  {submitting ? "Enviando..." : "Enviar link de redefinição"}
                </span>
              </button>
            </form>

            <div className="back-link-row">
              <Link href="/login" className="text-link">
                ← Voltar para o login
              </Link>
            </div>

            <p className="auth-exclusive-note">
              Acesso exclusivo para empresas convidadas pela Gumô Vibe Tech
            </p>
          </div>

          <footer className="legal-footer" aria-label="Informações legais">
            <span className="legal-copy-brand">© 2026 Gumô Flow</span>
            <span className="legal-copy-brand">suporte@gumovibetech.com.br</span>
          </footer>
        </section>
      </main>
    </div>
  );
}
