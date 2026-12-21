"use client";

import { useEffect, useRef, useState } from "react";

/**
 * "Gerar PDF" e "Enviar no WhatsApp" lado a lado (mesmo grupo, Gestalt).
 *
 * WhatsApp:
 * - Celular com Web Share de arquivos: compartilha o próprio PDF + mensagem; a pessoa
 *   escolhe o WhatsApp na folha de compartilhamento. O PDF é baixado antes, quando a
 *   tela abre, para o toque continuar valendo como gesto do usuário (Safari exige).
 * - Desktop (ou sem suporte): abre wa.me com a mensagem pronta (no mesmo clique, sem
 *   bloqueio de pop-up) e baixa o PDF para anexar na conversa.
 */
export default function ShareActions({ pdfUrl, fileName, title, message, whatsappUrl }) {
  const [mode, setMode] = useState("fallback"); // "share" | "fallback"
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    try {
      const coarse = window.matchMedia?.("(pointer: coarse)").matches;
      const probe = new File([new Blob(["%PDF"], { type: "application/pdf" })], "teste.pdf", {
        type: "application/pdf",
      });
      if (coarse && navigator.canShare?.({ files: [probe] })) {
        setMode("share");
        fetch(pdfUrl, { credentials: "same-origin" })
          .then((response) => (response.ok ? response.blob() : null))
          .then((blob) => {
            if (!cancelled && blob) fileRef.current = new File([blob], fileName, { type: "application/pdf" });
          })
          .catch(() => {});
      }
    } catch {
      // Sem Web Share: segue no modo desktop.
    }
    return () => {
      cancelled = true;
    };
  }, [pdfUrl, fileName]);

  function downloadPdf() {
    const link = document.createElement("a");
    link.href = `${pdfUrl}${pdfUrl.includes("?") ? "&" : "?"}download=1`;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function fallback({ openWindow = true } = {}) {
    let opened = null;
    if (openWindow) {
      // Com "noopener" o navegador devolve null; corta o opener à mão para saber se abriu.
      opened = window.open(whatsappUrl, "_blank");
      if (opened) opened.opener = null;
    }
    downloadPdf();
    setNote(
      opened || !openWindow
        ? "PDF baixado. Anexe o arquivo na conversa do WhatsApp que abriu."
        : "PDF baixado. O navegador bloqueou a nova aba: use o link abaixo para abrir o WhatsApp.",
    );
  }

  async function sendWhatsApp() {
    setNote("");
    if (mode !== "share") {
      fallback();
      return;
    }
    setBusy(true);
    try {
      let file = fileRef.current;
      if (!file) {
        const response = await fetch(pdfUrl, { credentials: "same-origin" });
        if (!response.ok) throw new Error("pdf");
        file = new File([await response.blob()], fileName, { type: "application/pdf" });
        fileRef.current = file;
      }
      await navigator.share({ files: [file], title, text: message });
    } catch (error) {
      if (error?.name !== "AbortError") fallback({ openWindow: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gf-share-group" role="group" aria-label="Compartilhar documento">
      <a className="btn" href={pdfUrl} target="_blank" rel="noreferrer">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
        Gerar PDF
      </a>
      <button type="button" className="btn gf-wa-action" onClick={sendWhatsApp} disabled={busy}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
        {busy ? "Preparando…" : "Enviar no WhatsApp"}
      </button>
      {note && (
        <p className="muted small gf-share-note" role="status">
          {note}{" "}
          {note.includes("bloqueou") && (
            <a href={whatsappUrl} target="_blank" rel="noreferrer">
              Abrir WhatsApp
            </a>
          )}
        </p>
      )}
    </div>
  );
}
