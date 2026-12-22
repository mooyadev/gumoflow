"use client";

import { useState } from "react";
import Link from "next/link";
import { FlowKineticStage, FlowTopBrandSvg } from "../login/flow-stage";
import "../login/login.css";
import { CheckIcon } from "@/components/icons";

function checkStrength(value) {
  return {
    length: value.length >= 8,
    letter: /\p{L}/u.test(value),
    number: /\d/.test(value),
  };
}

export function ResetPasswordClient({ token }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const rules = checkStrength(password);
  const hasToken = Boolean(token && token.trim().length >= 32);

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");

    if (!rules.length || !rules.letter || !rules.number) {
      setErrorMessage("A senha deve ter no mínimo 8 caracteres, com pelo menos 1 letra e 1 número.");
      return;
    }

    if (password !== confirm) {
      setErrorMessage("As senhas informadas não coincidem.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(data?.error || "Link inválido ou expirado. Solicite um novo link.");
        setSubmitting(false);
        return;
      }

      setSuccessMessage(
        data?.message || "Senha definida com sucesso. Você já pode entrar com sua nova senha.",
      );
      setSubmitting(false);
    } catch {
      setErrorMessage("Não foi possível conectar ao servidor. Tente novamente.");
      setSubmitting(false);
    }
  }

  return (
    <div className="gf-login-root">
      <main className="split-page">
        <FlowKineticStage />

        <section className="form-column" aria-labelledby="resetTitle">
          <header className="top-brand-bar" aria-label="Gumô Flow">
            <FlowTopBrandSvg />
          </header>

          <div className="form-center">
            <div className="eyebrow-pill">
              <span className="eyebrow-dot" aria-hidden="true" />
              <span>Nova senha</span>
            </div>

            <h1 id="resetTitle" className="auth-heading">
              Definir senha de acesso
            </h1>

            {!hasToken ? (
              <>
                <p className="gf-banner gf-banner--error" role="alert">
                  Link inválido ou incompleto. Solicite um novo link de redefinição ou peça um novo
                  convite ao administrador.
                </p>
                <div className="actions-stack">
                  <Link href="/esqueci-senha" className="auth-btn auth-btn--primary">
                    Solicitar novo link
                  </Link>
                  <Link href="/login" className="auth-btn">
                    Voltar para o login
                  </Link>
                </div>
              </>
            ) : successMessage ? (
              <>
                <p className="gf-banner gf-banner--ok" role="status">
                  {successMessage}
                </p>
                <Link href="/login?ok=senha" className="auth-btn auth-btn--primary">
                  Ir para o login
                </Link>
              </>
            ) : (
              <>
                <p className="auth-subcopy">
                  Escolha uma senha forte para acessar o Gumô Flow. Este link é de uso único.
                </p>

                {errorMessage && (
                  <p className="gf-banner gf-banner--error" role="alert">
                    {errorMessage}
                  </p>
                )}

                <form onSubmit={handleSubmit} className="email-form" noValidate>
                  <div className="field">
                    <label htmlFor="newPassword" className="field-label">Nova senha</label>
                    <div className="input-wrap">
                      <input
                        id="newPassword"
                        name="password"
                        type={showPass ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Mínimo 8 caracteres"
                        className="field-input field-input--password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="eye-toggle"
                        aria-label={showPass ? "Ocultar senha" : "Mostrar senha"}
                        aria-pressed={showPass}
                        onClick={() => setShowPass((v) => !v)}
                      >
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
                          <circle cx="12" cy="12" r="2.5" />
                          {showPass && <line x1="4" y1="20" x2="20" y2="4" />}
                        </svg>
                      </button>
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="confirmPassword" className="field-label">Confirmar nova senha</label>
                    <div className="input-wrap">
                      <input
                        id="confirmPassword"
                        name="confirm"
                        type={showConfirm ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Repita a nova senha"
                        className="field-input field-input--password"
                        value={confirm}
                        onChange={(e) => setConfirm(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="eye-toggle"
                        aria-label={showConfirm ? "Ocultar confirmação" : "Mostrar confirmação"}
                        aria-pressed={showConfirm}
                        onClick={() => setShowConfirm((v) => !v)}
                      >
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
                          <circle cx="12" cy="12" r="2.5" />
                          {showConfirm && <line x1="4" y1="20" x2="20" y2="4" />}
                        </svg>
                      </button>
                    </div>
                  </div>

                  <p className="password-rules">
                    <strong>Requisitos:</strong>{" "}
                    {rules.length ? <CheckIcon size={12} /> : "•"} 8+ caracteres ·{" "}
                    {rules.letter ? <CheckIcon size={12} /> : "•"} 1 letra ·{" "}
                    {rules.number ? <CheckIcon size={12} /> : "•"} 1 número
                  </p>

                  <button
                    type="submit"
                    className={`auth-btn auth-btn--primary${submitting ? " is-loading" : ""}`}
                    disabled={submitting}
                    aria-busy={submitting}
                  >
                    <span className="spinner" aria-hidden="true" />
                    <span className="btn-label">
                      {submitting ? "Salvando..." : "Salvar nova senha"}
                    </span>
                  </button>
                </form>

                <div className="back-link-row">
                  <Link href="/login" className="text-link">
                    ← Voltar para o login
                  </Link>
                </div>
              </>
            )}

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
