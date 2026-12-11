"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeProductPhoto, saveProductPhoto } from "./actions";

const MAX_SIDE = 900;

// Reduz a foto antes de enviar. O celular tira fotos grandes.
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("Sem imagem.");
  return new File([blob], "foto.jpg", { type: "image/jpeg" });
}

export default function ProductPhotoForm({ id, hasPhoto }) {
  const router = useRouter();
  const inputRef = useRef(null);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");

  function upload(event) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;

    setMessage("");
    startTransition(async () => {
      try {
        const file = await shrink(chosen);
        const data = new FormData();
        data.set("id", String(id));
        data.set("photo", file);

        const result = await saveProductPhoto(data);
        if (!result.ok) {
          setMessage(result.error);
          return;
        }
        setMessage("Foto atualizada.");
        router.refresh();
      } catch {
        setMessage("Não foi possível usar esta imagem.");
      } finally {
        if (inputRef.current) inputRef.current.value = "";
      }
    });
  }

  function remove() {
    setMessage("");
    startTransition(async () => {
      const data = new FormData();
      data.set("id", String(id));
      const result = await removeProductPhoto(data);
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      setMessage("Foto removida.");
      router.refresh();
    });
  }

  return (
    <div className="photo-form">
      <label className="field">
        <span>Foto do produto</span>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png"
          onChange={upload}
          disabled={pending}
        />
      </label>
      <div className="row-between">
        <span className="muted small">
          {pending ? "Enviando…" : "JPG ou PNG. A imagem é reduzida antes do envio."}
        </span>
        {hasPhoto && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={remove} disabled={pending}>
            Remover foto
          </button>
        )}
      </div>
      {message && <p className="small strong">{message}</p>}
    </div>
  );
}
