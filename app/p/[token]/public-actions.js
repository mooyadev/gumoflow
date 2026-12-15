"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { approvePublicQuote } from "./actions";

export function CopyPixButton({ payload }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      // Fallback para ambientes sem Clipboard API liberada.
      try {
        const el = document.createElement("textarea");
        el.value = payload;
        el.setAttribute("readonly", "");
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
        setCopied(true);
        setTimeout(() => setCopied(false), 2400);
      } catch {
        // Ignora se o navegador bloquear completamente.
      }
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`btn btn-block ${copied ? "gf-pub-copied" : "btn-primary"}`}
    >
      {copied ? (
        <>
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          Código Pix copiado!
        </>
      ) : (
        <>
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
          Copiar código Pix
        </>
      )}
    </button>
  );
}

function ApproveSubmit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-primary" disabled={pending}>
      {pending ? "Aprovando…" : "Aprovar orçamento"}
    </button>
  );
}

export function ApproveQuoteForm({ token }) {
  return (
    <form action={approvePublicQuote}>
      <input type="hidden" name="token" value={token} />
      <ApproveSubmit />
    </form>
  );
}
