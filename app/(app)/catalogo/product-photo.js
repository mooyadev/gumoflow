"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeProductPhoto, saveProductPhoto } from "./actions";

const MAX_SIDE = 900;

// Reduz a foto antes de enviar. O celular tira fotos grandes.
async function shrink(fileOrBlob, maxSide = MAX_SIDE) {
  const bitmap = await createImageBitmap(fileOrBlob);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  // Fundo branco para converter PNGs transparentes em JPG limpo.
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  if (!blob) throw new Error("Sem imagem.");
  return new File([blob], "foto.jpg", { type: "image/jpeg" });
}

async function dataUrlToBlob(dataUrl) {
  const response = await fetch(dataUrl);
  return response.blob();
}

export default function ProductPhotoForm({ id, hasPhoto, currentPhotoUrl = "" }) {
  const router = useRouter();
  const inputRef = useRef(null);
  const aiInputRef = useRef(null);
  const [pending, startTransition] = useTransition();
  const [aiLoading, setAiLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [comparison, setComparison] = useState(null);

  useEffect(() => {
    return () => {
      if (comparison?.revokeOriginal) {
        URL.revokeObjectURL(comparison.originalUrl);
      }
    };
  }, [comparison]);

  function clearComparison() {
    setComparison((prev) => {
      if (prev?.revokeOriginal) URL.revokeObjectURL(prev.originalUrl);
      return null;
    });
  }

  function upload(event) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;

    setMessage("");
    setError("");
    clearComparison();
    startTransition(async () => {
      try {
        const file = await shrink(chosen);
        const data = new FormData();
        data.set("id", String(id));
        data.set("photo", file);

        const result = await saveProductPhoto(data);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setMessage("Foto atualizada.");
        router.refresh();
      } catch {
        setError("Não foi possível usar esta imagem.");
      } finally {
        if (inputRef.current) inputRef.current.value = "";
      }
    });
  }

  async function runAiStandardize({ file = null, fromExisting = false }) {
    setMessage("");
    setError("");
    setAiLoading(true);
    let tempUrl = "";

    try {
      const form = new FormData();
      let originalFile = null;

      if (file) {
        originalFile = await shrink(file, 1024);
        tempUrl = URL.createObjectURL(originalFile);
        form.set("photo", originalFile);
      } else {
        form.set("productId", String(id));
      }

      const response = await fetch("/api/produtos/padronizar-foto", {
        method: "POST",
        body: form,
      });

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok || !payload?.ok || !payload?.image) {
        if (tempUrl) URL.revokeObjectURL(tempUrl);
        setError(payload?.error || "Não foi possível padronizar a foto com IA.");
        return;
      }

      clearComparison();
      setComparison({
        originalUrl: tempUrl || currentPhotoUrl,
        standardizedUrl: payload.image,
        originalFile,
        fromExisting,
        revokeOriginal: Boolean(tempUrl),
      });
    } catch {
      if (tempUrl) URL.revokeObjectURL(tempUrl);
      setError("Erro de conexão ao padronizar a foto com IA.");
    } finally {
      setAiLoading(false);
      if (aiInputRef.current) aiInputRef.current.value = "";
    }
  }

  function handleAiClick() {
    if (currentPhotoUrl) {
      runAiStandardize({ fromExisting: true });
    } else {
      aiInputRef.current?.click();
    }
  }

  function handleAiFileChange(event) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;
    runAiStandardize({ file: chosen, fromExisting: false });
  }

  function useStandardized() {
    if (!comparison?.standardizedUrl) return;
    setMessage("");
    setError("");
    startTransition(async () => {
      try {
        const blob = await dataUrlToBlob(comparison.standardizedUrl);
        const file = await shrink(blob);
        const data = new FormData();
        data.set("id", String(id));
        data.set("photo", file);

        const result = await saveProductPhoto(data);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        clearComparison();
        setMessage("Foto padronizada salva.");
        router.refresh();
      } catch {
        setError("Não foi possível salvar a foto padronizada.");
      }
    });
  }

  function keepOriginal() {
    if (!comparison) return;
    if (comparison.fromExisting || !comparison.originalFile) {
      clearComparison();
      setMessage("Foto original mantida.");
      return;
    }

    setMessage("");
    setError("");
    startTransition(async () => {
      try {
        const file = await shrink(comparison.originalFile);
        const data = new FormData();
        data.set("id", String(id));
        data.set("photo", file);
        const result = await saveProductPhoto(data);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        clearComparison();
        setMessage("Foto original salva.");
        router.refresh();
      } catch {
        setError("Não foi possível salvar a foto original.");
      }
    });
  }

  function remove() {
    setMessage("");
    setError("");
    clearComparison();
    startTransition(async () => {
      const data = new FormData();
      data.set("id", String(id));
      const result = await removeProductPhoto(data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage("Foto removida.");
      router.refresh();
    });
  }

  const busy = pending || aiLoading;

  return (
    <div className="photo-form">
      <label className="field">
        <span>Foto do produto</span>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png"
          onChange={upload}
          disabled={busy}
        />
      </label>

      <input
        ref={aiInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleAiFileChange}
        style={{ display: "none" }}
        aria-hidden="true"
        tabIndex={-1}
      />

      <div className="gf-photo-actions">
        <button
          type="button"
          className="btn btn-sm gf-ai-btn"
          onClick={handleAiClick}
          disabled={busy}
        >
          {aiLoading ? "Padronizando…" : "✨ Padronizar foto com IA"}
        </button>

        {hasPhoto && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={remove} disabled={busy}>
            Remover foto
          </button>
        )}
      </div>

      <span className="muted small">
        {aiLoading
          ? "Gerando versão de estúdio com fundo branco 1:1…"
          : pending
            ? "Salvando foto…"
            : "JPG ou PNG. A imagem é reduzida automaticamente antes do envio."}
      </span>

      {comparison && (
        <div className="gf-ai-compare" role="region" aria-label="Prévia de padronização com IA">
          <div className="gf-ai-grid">
            <figure className="gf-ai-figure">
              <figcaption>Original</figcaption>
              <img src={comparison.originalUrl} alt="Foto original do produto" />
            </figure>
            <figure className="gf-ai-figure is-studio">
              <figcaption>Padronizada</figcaption>
              <img src={comparison.standardizedUrl} alt="Foto padronizada com IA" />
            </figure>
          </div>
          <div className="gf-ai-compare-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={useStandardized}
              disabled={busy}
            >
              Usar padronizada
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={keepOriginal}
              disabled={busy}
            >
              Manter original
            </button>
          </div>
        </div>
      )}

      {error && <p className="alert small" style={{ margin: 0 }}>{error}</p>}
      {message && <p className="small strong">{message}</p>}
    </div>
  );
}
