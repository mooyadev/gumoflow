"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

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

/**
 * Avisa o servidor que o orçamento foi aberto num navegador de verdade. Prévias de link
 * e robôs só baixam o HTML e não chegam aqui; página pré-renderizada espera ser exibida.
 */
export function QuoteViewBeacon({ token }) {
  useEffect(() => {
    const send = () => {
      fetch(`/p/${token}/visita`, { method: "POST", keepalive: true }).catch(() => {});
    };
    if (!document.prerendering) {
      send();
      return undefined;
    }
    document.addEventListener("prerenderingchange", send, { once: true });
    return () => document.removeEventListener("prerenderingchange", send);
  }, [token]);
  return null;
}

export function ApproveQuoteForm({ token, defaultName, adjustUrl }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/p/${token}/aprovar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome: form.get("nome"), observacao: form.get("observacao") }),
      });
      const result = await response.json();
      if (result.ok) {
        // A página volta do servidor já com a confirmação no lugar deste formulário.
        router.refresh();
        return;
      }
      setError(result.error);
    } catch {
      setError("Não foi possível enviar. Confira a internet e tente de novo.");
    }
    setPending(false);
  }

  const adjustLink = adjustUrl && (
    <a className="btn" href={adjustUrl} target="_blank" rel="noreferrer">
      Pedir ajuste no WhatsApp
    </a>
  );

  if (!open) {
    return (
      <div className="gf-pub-approve-actions">
        <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
          Aprovar orçamento
        </button>
        {adjustLink}
      </div>
    );
  }

  return (
    <form className="gf-pub-approve-form" onSubmit={submit}>
      <label className="field">
        <span>Quem está aprovando</span>
        <input name="nome" defaultValue={defaultName} maxLength={80} autoComplete="name" required autoFocus />
      </label>
      <label className="field">
        <span>Observação (opcional)</span>
        <textarea name="observacao" rows={2} maxLength={500} placeholder="Ex.: entregar pela manhã" />
      </label>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="gf-pub-approve-actions">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Enviando…" : "Confirmar aprovação"}
        </button>
        {adjustLink}
      </div>
    </form>
  );
}
