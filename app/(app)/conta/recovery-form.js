"use client";

import { useState, useTransition } from "react";
import { createRecoveryCode } from "./actions";

export default function RecoveryForm({ hasCode }) {
  const [pending, startTransition] = useTransition();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  function generate() {
    setError("");
    setCode("");
    setCopied(false);

    startTransition(async () => {
      try {
        const result = await createRecoveryCode();
        if (!result.ok) {
          setError("Não foi possível gerar o código. Tente de novo.");
          return;
        }
        setCode(result.code);
      } catch {
        setError("Não foi possível gerar o código. Tente de novo.");
      }
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="stack">
      <div>
        <button type="button" className="btn" onClick={generate} disabled={pending}>
          {pending ? "Gerando…" : hasCode || code ? "Gerar outro código" : "Gerar código"}
        </button>
      </div>

      {error && <p className="alert">{error}</p>}

      {code && (
        <div className="ok">
          <p>
            <strong>Guarde este código agora.</strong> Ele não aparece de novo.
          </p>
          <p className="mono strong" style={{ fontSize: 20, letterSpacing: 1 }}>
            {code}
          </p>
          <button type="button" className="btn btn-sm" onClick={copy}>
            {copied ? "Copiado" : "Copiar código"}
          </button>
        </div>
      )}
    </div>
  );
}
