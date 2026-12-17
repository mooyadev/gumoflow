"use client";

import Link from "next/link";
import { FlowKineticStage, FlowTopBrandSvg } from "@/app/login/flow-stage";
import "@/app/login/login.css";

// Tela de status do Gumô Flow (404, erro inesperado, conta sem empresa),
// no mesmo padrão visual da tela de login. Reaproveita a marca oficial 04A
// de `FlowTopBrandSvg` sem alterar sua geometria.
export function FlowStatusScreen({
  eyebrow,
  title,
  description,
  primaryAction = null,
  secondaryAction = null,
  detail = null,
}) {
  return (
    <div className="gf-login-root">
      <main className="split-page">
        <FlowKineticStage />

        <section className="form-column" aria-labelledby="flowStatusTitle">
          <header className="top-brand-bar" aria-label="Gumô Flow">
            <FlowTopBrandSvg />
          </header>

          <div className="form-center">
            {eyebrow && (
              <div className="eyebrow-pill">
                <span className="eyebrow-dot" aria-hidden="true" />
                <span>{eyebrow}</span>
              </div>
            )}

            <h1 id="flowStatusTitle" className="auth-heading">
              {title}
            </h1>
            {description && <p className="auth-subcopy">{description}</p>}

            {primaryAction && <StatusAction action={primaryAction} primary />}

            {secondaryAction && (
              <div className="back-link-row">
                <StatusAction action={secondaryAction} />
              </div>
            )}

            {detail && <p className="auth-exclusive-note">{detail}</p>}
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

function StatusAction({ action, primary = false }) {
  const className = primary ? "auth-btn auth-btn--primary" : "text-link";
  if (typeof action.onClick === "function") {
    return (
      <button type="button" className={className} onClick={action.onClick}>
        <span className="btn-label">{action.label}</span>
      </button>
    );
  }
  return (
    <Link href={action.href} className={className}>
      {primary ? <span className="btn-label">{action.label}</span> : action.label}
    </Link>
  );
}
