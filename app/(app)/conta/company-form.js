"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeCompanyLogo, saveCompany, saveCompanyLogo } from "./actions";
import { CnpjLookupField } from "../cnpj-lookup-field";

const MAX_SIDE = 600;

// Reduz a logo antes de enviar e mantém o fundo transparente (PNG).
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

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Sem imagem.");
  return new File([blob], "logo.png", { type: "image/png" });
}

export default function CompanyForm({ id, name, cnpj = "", whatsapp = "", hasLogo, version }) {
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
        data.set("logo", file);

        const result = await saveCompanyLogo(data);
        if (!result.ok) {
          setMessage(result.error);
          return;
        }
        setMessage("Logo atualizada.");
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
      const result = await removeCompanyLogo(data);
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      setMessage("Logo removida.");
      router.refresh();
    });
  }

  return (
    <div className="stack">
      <div className="company-preview">
        {hasLogo ? (
          <img
            src={`/empresa/logo?id=${id}&v=${encodeURIComponent(version)}`}
            alt="Logo da empresa"
            className="company-preview-img"
          />
        ) : (
          <span className="muted small">Nenhuma logo enviada ainda.</span>
        )}
      </div>

      <form action={saveCompany} className="stack">
        <input type="hidden" name="id" value={id} />
        <div className="field">
          <label htmlFor={`empresa-${id}-cnpj`}>CNPJ (opcional)</label>
          <CnpjLookupField
            id={`empresa-${id}-cnpj`}
            name="cnpj"
            defaultValue={cnpj}
            fieldLabels={{ name: "Nome da empresa" }}
            buildFields={(data) => ({ name: (data.nome_fantasia || data.razao_social).slice(0, 80) })}
          />
        </div>
        <label className="field">
          <span>Nome da empresa</span>
          <input name="name" defaultValue={name} placeholder="Nome que aparece no painel" maxLength={80} />
        </label>
        <label className="field">
          <span>WhatsApp da empresa (opcional)</span>
          <input
            name="whatsapp"
            defaultValue={whatsapp}
            inputMode="tel"
            placeholder="(65) 99999-0000"
            maxLength={20}
          />
          <small className="muted">Aparece na capa do catálogo em PDF e recebe os pedidos de ajuste do orçamento.</small>
        </label>
        <div>
          <button type="submit" className="btn btn-primary">
            Salvar empresa
          </button>
        </div>
      </form>

      <div className="photo-form">
        <label className="field">
          <span>Logo da empresa</span>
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
          {hasLogo && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={remove} disabled={pending}>
              Remover logo
            </button>
          )}
        </div>
        {message && <p className="small strong">{message}</p>}
      </div>
    </div>
  );
}
