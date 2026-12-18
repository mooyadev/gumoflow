"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FlowKineticStage, FlowTopBrandSvg } from "./flow-stage";
import "./login.css";

const STORAGE_KEY = "gumo_flow_last_auth_method";

const ERROR_MESSAGES = {
  "1": "E-mail ou senha inválidos.",
  rate_limit: "Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.",
  google: "Não foi possível concluir o login com o Google. Tente novamente.",
  google_sem_conta:
    "Esta conta Google ainda não tem acesso cadastrado. Peça um convite ao administrador ou entre com e-mail e senha.",
  google_config:
    "O login com Google ainda está sendo configurado neste ambiente. Use e-mail e senha por enquanto.",
  microsoft: "Não foi possível concluir o login com a Microsoft. Tente novamente.",
  microsoft_sem_conta:
    "Esta conta Microsoft ainda não tem acesso cadastrado. Peça um convite ao administrador ou entre com e-mail e senha.",
  microsoft_config:
    "O login com Microsoft ainda está sendo configurado neste ambiente. Use e-mail e senha por enquanto.",
};

const LEGAL_COPY = {
  privacidade: {
    title: "Política de privacidade",
    body: "Seus dados de acesso e registros comerciais no Gumô Flow são utilizados exclusivamente para autenticação e operação da sua conta na plataforma da Gumô Vibe Tech.",
  },
  termos: {
    title: "Termos de uso",
    body: "O acesso ao Gumô Flow é restrito a usuários autorizados. Em caso de dúvidas ou suporte, entre em contato pelo e-mail suporte@gumovibetech.com.br.",
  },
};

export function LoginClient({ errorCode, okCode }) {
  const [showPassword, setShowPassword] = useState(false);
  const [lastMethod, setLastMethod] = useState(null);
  const [emailVal, setEmailVal] = useState("");
  const [passVal, setPassVal] = useState("");
  const [emailErr, setEmailErr] = useState("");
  const [passErr, setPassErr] = useState("");
  const [apiError, setApiError] = useState("");
  const [submitting, setSubmitting] = useState(null);
  const [legalKey, setLegalKey] = useState(null);

  const emailInputRef = useRef(null);
  const passInputRef = useRef(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "google" || saved === "microsoft" || saved === "email") setLastMethod(saved);
    } catch {}
  }, []);

  useEffect(() => {
    if (!legalKey) return;
    const onKey = (e) => {
      if (e.key === "Escape") setLegalKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [legalKey]);

  function handleOAuthLogin(provider) {
    try {
      window.localStorage.setItem(STORAGE_KEY, provider);
    } catch {}
    setSubmitting(provider);
    window.location.href = `/api/auth/${provider}`;
  }

  async function handleEmailSubmit(e) {
    e.preventDefault();
    setApiError("");

    const email = emailVal.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    let invalid = false;

    if (!email) {
      setEmailErr("Digite seu e-mail para continuar.");
      invalid = true;
    } else if (!emailRegex.test(email)) {
      setEmailErr("Digite um e-mail válido (ex.: nome@empresa.com.br).");
      invalid = true;
    } else {
      setEmailErr("");
    }

    if (!passVal) {
      setPassErr("Digite sua senha.");
      if (!invalid) passInputRef.current?.focus();
      invalid = true;
    } else {
      setPassErr("");
    }

    if (invalid) {
      if (!email || !emailRegex.test(email)) emailInputRef.current?.focus();
      return;
    }

    try {
      window.localStorage.setItem(STORAGE_KEY, "email");
    } catch {}

    setSubmitting("email");

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: passVal }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setApiError(data?.error || "E-mail ou senha inválidos.");
        setSubmitting(null);
        return;
      }

      window.location.href = data?.redirectTo || "/pedidos";
    } catch {
      setApiError("Não foi possível conectar ao servidor. Tente novamente.");
      setSubmitting(null);
    }
  }

  const serverError = apiError || (errorCode ? ERROR_MESSAGES[errorCode] || ERROR_MESSAGES["1"] : null);
  const serverOk = okCode === "senha" ? "Senha alterada com sucesso. Entre com a nova senha." : null;
  const legalData = legalKey ? LEGAL_COPY[legalKey] : null;

  return (
    <div className="gf-login-root">
      <main className="split-page">
        {/* ESQUERDA (DESKTOP) / TOPO (MOBILE): PALCO CINÉTICO 04A */}
        <FlowKineticStage />

        {/* DIREITA (DESKTOP) / INFERIOR (MOBILE): CARD LIMPO DE ACESSO */}
        <section className="form-column" aria-labelledby="loginTitle">
          <header className="top-brand-bar" aria-label="Gumô Flow">
            <FlowTopBrandSvg />
          </header>

          <div className="form-center">
            <div className="eyebrow-pill">
              <span className="eyebrow-dot" aria-hidden="true" />
              <span>Acesso seguro</span>
            </div>

            <h1 id="loginTitle" className="auth-heading">
              Bem-vindo de volta!
            </h1>

            {serverError && (
              <p className="gf-banner gf-banner--error" role="alert">
                {serverError}
              </p>
            )}
            {serverOk && (
              <p className="gf-banner gf-banner--ok" role="status">
                {serverOk}
              </p>
            )}

            <div className="actions-stack actions-stack--oauth">
              <button
                type="button"
                className={`auth-btn auth-btn--oauth${lastMethod === "google" ? " has-last-used" : ""}${submitting === "google" ? " is-loading" : ""}`}
                onClick={() => handleOAuthLogin("google")}
                disabled={submitting !== null}
                aria-busy={submitting === "google"}
                aria-label="Continuar com Google"
              >
                <span className="spinner" aria-hidden="true" />
                <span className="btn-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="20" height="20">
                    <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88z" />
                    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z" />
                    <path fill="#FBBC05" d="M5.28 14.28A7.21 7.21 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1z" />
                    <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1c.95-2.84 3.6-4.95 6.72-4.95z" />
                  </svg>
                </span>
                <span className="btn-label" aria-hidden="true">
                  {submitting === "google" ? (
                    "Conectando..."
                  ) : (
                    <>
                      <span className="btn-label-prefix">Continuar com </span>Google
                    </>
                  )}
                </span>
                <span className="last-used-badge" aria-label="Último método usado">
                  Último usado
                </span>
              </button>

              <button
                type="button"
                className={`auth-btn auth-btn--oauth${lastMethod === "microsoft" ? " has-last-used" : ""}${submitting === "microsoft" ? " is-loading" : ""}`}
                onClick={() => handleOAuthLogin("microsoft")}
                disabled={submitting !== null}
                aria-busy={submitting === "microsoft"}
                aria-label="Continuar com Microsoft"
              >
                <span className="spinner" aria-hidden="true" />
                <span className="btn-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="20" height="20">
                    <rect x="1" y="1" width="10.5" height="10.5" fill="#F25022" />
                    <rect x="12.5" y="1" width="10.5" height="10.5" fill="#7FBA00" />
                    <rect x="1" y="12.5" width="10.5" height="10.5" fill="#00A4EF" />
                    <rect x="12.5" y="12.5" width="10.5" height="10.5" fill="#FFB900" />
                  </svg>
                </span>
                <span className="btn-label" aria-hidden="true">
                  {submitting === "microsoft" ? (
                    "Conectando..."
                  ) : (
                    <>
                      <span className="btn-label-prefix">Continuar com </span>Microsoft
                    </>
                  )}
                </span>
                <span className="last-used-badge" aria-label="Último método usado">
                  Último usado
                </span>
              </button>
            </div>

            <div className="auth-divider" role="separator">
              <span>ou entre com seu e-mail</span>
            </div>

            <form onSubmit={handleEmailSubmit} className="email-form" noValidate>
              <div className="field">
                <label htmlFor="emailInput" className="field-label">E-mail</label>
                <input
                  ref={emailInputRef}
                  id="emailInput"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="voce@empresa.com.br"
                  className="field-input"
                  value={emailVal}
                  onChange={(e) => {
                    setEmailVal(e.target.value);
                    if (emailErr) setEmailErr("");
                    if (apiError) setApiError("");
                  }}
                  aria-invalid={Boolean(emailErr)}
                  aria-describedby="emailError"
                  required
                />
                <p id="emailError" className={`field-error${emailErr ? " is-visible" : ""}`} role="alert">
                  {emailErr}
                </p>
              </div>

              <div className="field">
                <label htmlFor="passwordInput" className="field-label">Senha</label>
                <div className="input-wrap">
                  <input
                    ref={passInputRef}
                    id="passwordInput"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Sua senha"
                    className="field-input field-input--password"
                    value={passVal}
                    onChange={(e) => {
                      setPassVal(e.target.value);
                      if (passErr) setPassErr("");
                      if (apiError) setApiError("");
                    }}
                    aria-invalid={Boolean(passErr)}
                    aria-describedby="passwordError"
                    required
                  />
                  <button
                    type="button"
                    className="eye-toggle"
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {!showPassword ? (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
                        <path d="M7.5 8.5L12 5.2L16.5 8.5" stroke="#2563EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M12 10.5C9.24 10.5 7 12.74 7 15.5C7 18.26 9.24 20.5 12 20.5C14.76 20.5 17 18.26 17 15.5C17 12.74 14.76 10.5 12 10.5Z" stroke="currentColor" strokeWidth="1.8" />
                        <line x1="12" y1="9.2" x2="12" y2="12.2" stroke="#FFFFFF" strokeWidth="2.2" />
                        <circle cx="12" cy="15.5" r="1.8" fill="currentColor" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
                        <path d="M7.5 8.5L12 5.2L16.5 8.5" stroke="#2563EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M7 15.5C7 18.26 9.24 20.5 12 20.5C14.76 20.5 17 18.26 17 15.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                        <line x1="5" y1="19" x2="19" y2="11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </svg>
                    )}
                  </button>
                </div>
                <p id="passwordError" className={`field-error${passErr ? " is-visible" : ""}`} role="alert">
                  {passErr}
                </p>
              </div>

              <div className="form-row">
                <span className="checkbox-label" style={{ cursor: "default" }}>
                  Sessão segura por 30 dias
                </span>
                <Link href="/esqueci-senha" className="text-link">
                  Esqueci minha senha
                </Link>
              </div>

              <button
                type="submit"
                className={`auth-btn auth-btn--primary${submitting === "email" ? " is-loading" : ""}`}
                disabled={submitting !== null}
                aria-busy={submitting === "email"}
              >
                <span className="spinner" aria-hidden="true" />
                <span className="btn-label">
                  {submitting === "email" ? "Entrando..." : "Entrar"}
                </span>
              </button>
            </form>

            <p className="auth-exclusive-note">
              Acesso exclusivo para empresas convidadas pela Gumô Vibe Tech
            </p>
          </div>

          <footer className="legal-footer" aria-label="Informações legais">
            <span className="legal-copy-brand">© 2026 Gumô Flow</span>
            <div className="legal-links-group">
              <button type="button" className="legal-link" onClick={() => setLegalKey("privacidade")}>
                Política de privacidade
              </button>
              <span className="legal-dot" aria-hidden="true">•</span>
              <button type="button" className="legal-link" onClick={() => setLegalKey("termos")}>
                Termos de uso
              </button>
            </div>
          </footer>
        </section>
      </main>

      {/* Modal Legal */}
      <div
        className={`modal-backdrop${legalData ? " is-open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modalTitle"
        onClick={(e) => {
          if (e.target === e.currentTarget) setLegalKey(null);
        }}
      >
        <div className="modal-sheet">
          <div className="modal-header">
            <h2 id="modalTitle" className="modal-title">
              {legalData?.title || ""}
            </h2>
            <button
              type="button"
              className="modal-close"
              aria-label="Fechar"
              onClick={() => setLegalKey(null)}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
          <p className="modal-body">{legalData?.body || ""}</p>
        </div>
      </div>
    </div>
  );
}
