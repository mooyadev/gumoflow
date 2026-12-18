"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  CHECKLIST_ACTIVE,
  CHECKLIST_CLOSED,
  CHECKLIST_HIDDEN,
  ONBOARDING_EVENT,
  checklistVisibility,
  onboardingProgress,
  readOnboarding,
  writeOnboarding,
} from "@/lib/onboarding";

function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

// Checklist vivo de "Primeiros passos" no topo do painel. Os passos vêm dos dados
// reais (servidor); só ocultar/fechar é salvo no navegador, por usuário + empresa.
export function FirstStepsChecklist({ userId, companyId, steps }) {
  const [visible, setVisible] = useState(false);
  const titleId = useId();
  const progress = onboardingProgress(steps);
  const nextKey = steps.find((step) => !step.done)?.key;

  const sync = useCallback(() => {
    const storage = safeStorage();
    const show = checklistVisibility({ storage, userId, companyId, steps });
    // Marca que esta conta acompanhou o guia: ao bater 4/4 mostra o banner de conclusão.
    if (show && !progress.complete && !readOnboarding(storage, "checklist", userId, companyId)) {
      writeOnboarding(storage, "checklist", userId, companyId, CHECKLIST_ACTIVE);
    }
    setVisible(show);
  }, [userId, companyId, steps, progress.complete]);

  useEffect(() => {
    sync();
    function onEvent(event) {
      if (event?.detail?.action === "sync") sync();
    }
    window.addEventListener(ONBOARDING_EVENT, onEvent);
    return () => window.removeEventListener(ONBOARDING_EVENT, onEvent);
  }, [sync]);

  if (!visible || !companyId) return null;

  const persist = (value) => {
    writeOnboarding(safeStorage(), "checklist", userId, companyId, value);
    setVisible(false);
  };

  return (
    <section className={`gf-steps${progress.complete ? " is-complete" : ""}`} aria-labelledby={titleId}>
      <header className="gf-steps-head">
        <div className="gf-steps-title">
          <h2 id={titleId}>Primeiros passos</h2>
          <p>
            {progress.complete
              ? "Sua empresa está pronta para vender pelo Gumô Flow."
              : "Deixe o Flow pronto para vender. Cada passo é marcado sozinho conforme você usa."}
          </p>
        </div>
        <div className="gf-steps-meta">
          <span className="gf-steps-count" aria-label={`${progress.done} de ${progress.total} passos concluídos`}>
            {progress.done}/{progress.total}
          </span>
          {!progress.complete && (
            <button type="button" className="gf-steps-hide" onClick={() => persist(CHECKLIST_HIDDEN)}>
              Ocultar
            </button>
          )}
        </div>
      </header>

      <div
        className="gf-steps-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
        aria-label="Progresso dos primeiros passos"
      >
        <span style={{ width: `${progress.percent}%` }} />
      </div>

      {progress.complete ? (
        <div className="gf-steps-done" role="status">
          <span className="gf-steps-done-icon">
            <CheckIcon />
          </span>
          <p>
            <strong>Tudo pronto!</strong> Os 4 primeiros passos foram concluídos.
          </p>
          <button type="button" className="gf-steps-close" onClick={() => persist(CHECKLIST_CLOSED)}>
            Fechar guia
          </button>
        </div>
      ) : (
        <ol className="gf-steps-grid">
          {steps.map((step, i) => (
            <li
              key={step.key}
              className={step.done ? "is-done" : step.key === nextKey ? "is-next" : ""}
            >
              <Link href={step.href} className="gf-step" aria-label={`${step.title}${step.done ? " (concluído)" : ""}`}>
                <span className="gf-step-check" aria-hidden="true">
                  {step.done ? <CheckIcon /> : i + 1}
                </span>
                <span className="gf-step-text">
                  <strong>{step.title}</strong>
                  <small>{step.done ? "Concluído" : step.hint}</small>
                </span>
                {!step.done && (
                  <span className="gf-step-cta">
                    <span className="gf-step-cta-label">{step.cta}</span>
                    <ArrowIcon />
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
