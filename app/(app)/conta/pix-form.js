"use client";

import { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { generatePixQr, normalizePixText } from "@/lib/pix";
import { saveCompanyPix } from "./actions";

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-primary" disabled={pending}>
      {pending ? "Salvando…" : "Salvar configuração do Pix"}
    </button>
  );
}

export default function PixForm({
  id,
  companyName,
  pixEnabled,
  pixKey,
  pixName,
  pixCity,
  pixOnQuote,
}) {
  const [enabled, setEnabled] = useState(Boolean(pixEnabled));
  const [key, setKey] = useState(pixKey || "");
  const [name, setName] = useState(pixName || "");
  const [city, setCity] = useState(pixCity || "");
  const [onQuote, setOnQuote] = useState(Boolean(pixOnQuote));
  const [copied, setCopied] = useState(false);

  const effectiveName = name.trim() || companyName || "LOJA";
  const effectiveCity = city.trim() || "BRASIL";

  const preview = useMemo(() => {
    const cleanKey = key.trim();
    if (!cleanKey) return null;
    try {
      return generatePixQr(
        {
          key: cleanKey,
          name: effectiveName,
          city: effectiveCity,
          txid: "TESTEGUMO",
        },
        { ariaLabel: "Pré-visualização do QR Code Pix" },
      );
    } catch {
      return null;
    }
  }, [key, effectiveName, effectiveCity]);

  async function copyTestCode() {
    if (!preview?.payload) return;
    try {
      await navigator.clipboard.writeText(preview.payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard bloqueado pelo navegador.
    }
  }

  return (
    <div className="gf-pix-layout">
      <form action={saveCompanyPix} className="stack gf-pix-form">
        <input type="hidden" name="id" value={id} />

        <label className="gf-switch-row">
          <input
            type="checkbox"
            name="pix_enabled"
            value="1"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="gf-switch-input"
          />
          <span className="gf-switch-track" aria-hidden="true">
            <span className="gf-switch-thumb" />
          </span>
          <span className="gf-switch-text">
            <strong>Habilitar cobrança via Pix</strong>
            <small className="muted">
              Exibe QR Code e Pix Copia e Cola no PDF e na página pública do pedido.
            </small>
          </span>
        </label>

        <label className="field">
          <span>Chave Pix</span>
          <input
            name="pix_key"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="CPF, CNPJ, e-mail, +5565999990000 ou chave aleatória"
            maxLength={77}
            required={enabled}
          />
        </label>

        <div className="form-grid" style={{ marginTop: 0 }}>
          <label className="field">
            <span className="gf-field-label-row">
              <span>Titular</span>
              <small className="muted gf-num">{name.length}/25</small>
            </span>
            <input
              name="pix_name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 25))}
              placeholder={normalizePixText(companyName, 25, "Nome do recebedor")}
              maxLength={25}
            />
          </label>

          <label className="field">
            <span className="gf-field-label-row">
              <span>Cidade</span>
              <small className="muted gf-num">{city.length}/15</small>
            </span>
            <input
              name="pix_city"
              value={city}
              onChange={(e) => setCity(e.target.value.slice(0, 15))}
              placeholder="Ex.: Cuiaba"
              maxLength={15}
            />
          </label>
        </div>

        <label className="checkbox gf-pix-check">
          <input
            type="checkbox"
            name="pix_on_quote"
            value="1"
            checked={onQuote}
            onChange={(e) => setOnQuote(e.target.checked)}
          />
          <span>
            Exibir Pix também em orçamentos{" "}
            <span className="muted small">(por padrão aparece a partir de Aprovado)</span>
          </span>
        </label>

        <div>
          <SaveButton />
        </div>
      </form>

      <div className="gf-pix-preview">
        <div className="gf-pix-preview-head">
          <span className="gf-pix-badge">Teste ao vivo</span>
          <span className="muted small">
            {enabled ? "Ativo nos pedidos" : "Desativado (somente prévia)"}
          </span>
        </div>

        {preview ? (
          <>
            <div
              className="gf-qr-box"
              dangerouslySetInnerHTML={{ __html: preview.svg }}
            />
            <div className="gf-pix-preview-meta">
              <strong>{normalizePixText(effectiveName, 25, "LOJA")}</strong>
              <span className="muted small">
                {normalizePixText(effectiveCity, 15, "BRASIL")} · {key.trim()}
              </span>
            </div>
            <p className="muted small gf-pix-hint">
              Aponte a câmera do app do seu banco para validar a chave Pix na hora (sem valor fixo).
            </p>
            <button type="button" className="btn btn-sm" onClick={copyTestCode}>
              {copied ? "Código copiado!" : "Copiar Pix de teste"}
            </button>
          </>
        ) : (
          <div className="gf-pix-empty">
            <p className="muted small">
              Digite sua <strong>Chave Pix</strong> ao lado para gerar o QR Code ao vivo e validar no
              app do seu banco antes de salvar.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
