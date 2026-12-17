"use client";

import { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  generatePixQr,
  inferPixKeyType,
  normalizePixKey,
  normalizePixText,
  PIX_KEY_TYPES,
} from "@/lib/pix";
import { saveCompanyPix } from "./actions";

const KEY_FIELD_META = {
  celular: {
    placeholder: "(65) 99910-4264",
    inputMode: "tel",
    hint: "Salvo com +55 automaticamente (padrão DICT do Banco Central).",
  },
  cpf: {
    placeholder: "000.000.000-00",
    inputMode: "numeric",
    hint: "Pontos e traços são removidos automaticamente (11 dígitos).",
  },
  cnpj: {
    placeholder: "00.000.000/0001-00",
    inputMode: "numeric",
    hint: "Pontos, barra e traço são removidos automaticamente (14 dígitos).",
  },
  email: {
    placeholder: "financeiro@suaempresa.com.br",
    inputMode: "email",
    hint: "Convertido automaticamente para minúsculas.",
  },
  aleatoria: {
    placeholder: "00000000-0000-0000-0000-000000000000",
    inputMode: "text",
    hint: "Cole a chave aleatória (UUID) gerada no seu banco.",
  },
};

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
  const [keyType, setKeyType] = useState(() => (pixKey ? inferPixKeyType(pixKey) : "celular"));
  const [key, setKey] = useState(pixKey || "");
  const [name, setName] = useState(pixName || "");
  const [city, setCity] = useState(pixCity || "");
  const [onQuote, setOnQuote] = useState(Boolean(pixOnQuote));
  const [copied, setCopied] = useState(false);

  const effectiveName = name.trim() || companyName || "LOJA";
  const effectiveCity = city.trim() || "BRASIL";
  const normalizedKey = useMemo(() => normalizePixKey(key, keyType), [key, keyType]);
  const keyMeta = KEY_FIELD_META[keyType] ?? KEY_FIELD_META.aleatoria;

  const preview = useMemo(() => {
    if (!normalizedKey) return null;
    try {
      return generatePixQr(
        {
          key: normalizedKey,
          keyType,
          name: effectiveName,
          city: effectiveCity,
          txid: "TESTEGUMO",
        },
        { ariaLabel: "Pré-visualização do QR Code Pix" },
      );
    } catch {
      return null;
    }
  }, [normalizedKey, keyType, effectiveName, effectiveCity]);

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

        <div className="form-grid" style={{ marginTop: 0 }}>
          <label className="field">
            <span>Tipo de chave Pix</span>
            <select
              name="pix_key_type"
              value={keyType}
              onChange={(e) => setKeyType(e.target.value)}
            >
              {PIX_KEY_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Chave Pix</span>
            <input
              name="pix_key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              inputMode={keyMeta.inputMode}
              placeholder={keyMeta.placeholder}
              maxLength={77}
              required={enabled}
            />
          </label>
        </div>

        <p className="muted small" style={{ marginTop: -4 }}>
          {normalizedKey && normalizedKey !== key.trim() ? (
            <>
              Padrão Banco Central (DICT): <strong className="mono">{normalizedKey}</strong>
            </>
          ) : (
            keyMeta.hint
          )}
        </p>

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
            <div className="gf-qr-box">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox={`0 0 ${preview.svgParts.viewSize} ${preview.svgParts.viewSize}`}
                shapeRendering="crispEdges"
                role="img"
                aria-label={preview.svgParts.ariaLabel}
              >
                <rect
                  width={preview.svgParts.viewSize}
                  height={preview.svgParts.viewSize}
                  fill={preview.svgParts.lightColor}
                />
                <path d={preview.svgParts.pathData} fill={preview.svgParts.darkColor} />
              </svg>
            </div>
            <div className="gf-pix-preview-meta">
              <strong>{normalizePixText(effectiveName, 25, "LOJA")}</strong>
              <span className="muted small">
                {normalizePixText(effectiveCity, 15, "BRASIL")} ·{" "}
                <span className="mono">{normalizedKey}</span>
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
              Escolha o tipo e digite sua <strong>Chave Pix</strong> ao lado para gerar o QR Code ao
              vivo e validar no app do seu banco antes de salvar.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
