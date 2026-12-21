"use client";

import { useState } from "react";
import { brl } from "@/lib/format";
import { MAX_TIERS, parseMoneyToCents } from "@/lib/pricing";

const SUGGESTED_ROWS = 3;

function centsToInput(cents) {
  return (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
}

function initialRows(tiers) {
  const rows = (tiers ?? []).map((tier) => ({
    qty: String(tier.min_qty),
    price: centsToInput(tier.unit_price_cents),
  }));
  while (rows.length < SUGGESTED_ROWS) rows.push({ qty: "", price: "" });
  return rows;
}

/**
 * Bloco colapsável "Atacado e Embalagem" do cadastro de produto.
 * Começa com 3 faixas sugeridas (Lei de Miller); "+ Faixa" abre mais.
 * Linhas vazias são ignoradas pelo servidor.
 */
export default function VolumeFields({ idPrefix, tiers = [], minQty = 1, packMultiple = 1, unit = "un", basePriceCents = 0 }) {
  const [rows, setRows] = useState(() => initialRows(tiers));
  const filled = (tiers ?? []).length;
  const pack = Number(packMultiple) > 1 ? Number(packMultiple) : 0;

  function setRow(index, field, value) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  return (
    <details className="gf-secondary span-all">
      <summary>
        Atacado e Embalagem
        {filled > 0 && <span className="gf-summary-count"> · {filled === 1 ? "1 faixa" : `${filled} faixas`}</span>}
        {pack > 0 && <span className="gf-summary-count"> · caixa com {pack}</span>}
      </summary>
      <input type="hidden" name="volume_fields" value="1" />

      <div className="form-grid">
        <label className="field">
          <span>Pedido mínimo ({unit || "un"})</span>
          <input
            name="min_qty"
            inputMode="numeric"
            className="mono"
            defaultValue={Number(minQty) > 1 ? String(minQty) : ""}
            placeholder="1"
            aria-describedby={`${idPrefix}-min-ajuda`}
          />
          <small id={`${idPrefix}-min-ajuda`} className="muted">
            Abaixo disso o pedido mostra um aviso.
          </small>
        </label>
        <label className="field">
          <span>Múltiplo da embalagem</span>
          <input
            name="pack_multiple"
            inputMode="numeric"
            className="mono"
            defaultValue={pack ? String(pack) : ""}
            placeholder="1"
            aria-describedby={`${idPrefix}-pack-ajuda`}
          />
          <small id={`${idPrefix}-pack-ajuda`} className="muted">
            Ex.: 12 para caixa fechada. O pedido sugere o ajuste.
          </small>
        </label>
      </div>

      <fieldset className="gf-fieldset gf-tiers">
        <legend>Preço por quantidade</legend>
        <p className="muted small gf-tiers-help">
          A partir da quantidade, vale o preço unitário da faixa
          {basePriceCents > 0 ? ` (catálogo: ${brl(basePriceCents)})` : ""}. A faixa só é aplicada quando
          sai mais barata que o preço do cliente.
        </p>
        {rows.map((row, index) => {
          const cents = parseMoneyToCents(row.price);
          const pct =
            basePriceCents > 0 && cents !== null && cents < basePriceCents
              ? Math.round(((basePriceCents - cents) / basePriceCents) * 1000) / 10
              : null;
          return (
            <div className="gf-tier-row" key={index}>
              <label className="field">
                <span>A partir de</span>
                <input
                  name="tier_qty"
                  inputMode="numeric"
                  className="mono"
                  value={row.qty}
                  onChange={(event) => setRow(index, "qty", event.target.value)}
                  placeholder={String((index + 1) * (pack || 10))}
                  aria-label={`Faixa ${index + 1}: quantidade mínima`}
                />
              </label>
              <label className="field">
                <span>Preço unitário (R$)</span>
                <input
                  name="tier_price"
                  inputMode="decimal"
                  className="mono"
                  value={row.price}
                  onChange={(event) => setRow(index, "price", event.target.value)}
                  placeholder="0,00"
                  aria-label={`Faixa ${index + 1}: preço unitário`}
                />
              </label>
              <span className="gf-tier-pct mono" aria-live="polite">
                {pct !== null ? `−${pct.toLocaleString("pt-BR")}%` : ""}
              </span>
            </div>
          );
        })}
        {rows.length < MAX_TIERS && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setRows((current) => [...current, { qty: "", price: "" }])}
          >
            + Faixa
          </button>
        )}
      </fieldset>
    </details>
  );
}
