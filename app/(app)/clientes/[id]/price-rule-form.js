"use client";

import { useMemo, useState } from "react";
import { brl } from "@/lib/format";
import { normalizePct, parseMoneyToCents, resolveUnitPrice } from "@/lib/pricing";

/**
 * Adicionar/atualizar preço especial: busca rápida de produto + "Preço fixo (R$)" ou "Desconto (%)".
 * A gravação e a validação acontecem no servidor (Server Action `action`).
 */
export default function PriceRuleForm({ clientId, products, action }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState("fixed");
  const [value, setValue] = useState("");

  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term || selected) return [];
    return products
      .filter(
        (product) =>
          product.name.toLowerCase().includes(term) ||
          String(product.code || "").toLowerCase().includes(term) ||
          String(product.sku || "").toLowerCase().includes(term),
      )
      .slice(0, 8);
  }, [query, products, selected]);

  const preview = useMemo(() => {
    if (!selected) return null;
    const rule =
      mode === "fixed"
        ? { pricing_mode: "fixed", fixed_price_cents: parseMoneyToCents(value) }
        : { pricing_mode: "discount_pct", discount_pct: normalizePct(value) };
    const hasValue = mode === "fixed" ? rule.fixed_price_cents !== null : rule.discount_pct !== null;
    if (!hasValue) return null;
    return resolveUnitPrice({ basePriceCents: selected.price_cents, rule });
  }, [selected, mode, value]);

  function pick(product) {
    setSelected(product);
    setQuery(product.name);
  }

  function clear() {
    setSelected(null);
    setQuery("");
  }

  return (
    <form action={action} className="stack">
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="productId" value={selected?.id ?? ""} />

      <div className="gf-rule-form">
        <div className="field">
          <label htmlFor="regra-produto">Produto</label>
          <div className="search-box">
            <input
              id="regra-produto"
              type="search"
              autoComplete="off"
              placeholder="Buscar por nome, código ou SKU"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (selected) setSelected(null);
              }}
              aria-describedby="regra-produto-ajuda"
            />
          </div>
          <small id="regra-produto-ajuda" className="muted">
            {selected
              ? `Catálogo: ${brl(selected.price_cents)} / ${selected.unit || "un"}`
              : "Digite para buscar no catálogo."}
          </small>
        </div>

        <fieldset className="field gf-fieldset">
          <legend>Tipo de preço</legend>
          <div className="gf-rule-mode">
            <label>
              <input
                type="radio"
                name="mode"
                value="fixed"
                checked={mode === "fixed"}
                onChange={() => setMode("fixed")}
              />
              Preço fixo (R$)
            </label>
            <label>
              <input
                type="radio"
                name="mode"
                value="discount_pct"
                checked={mode === "discount_pct"}
                onChange={() => setMode("discount_pct")}
              />
              Desconto (%)
            </label>
          </div>
        </fieldset>

        <label className="field">
          <span>{mode === "fixed" ? "Preço (R$)" : "Desconto (%)"}</span>
          <input
            name="value"
            className="mono"
            inputMode="decimal"
            required
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={mode === "fixed" ? "0,00" : "5"}
          />
        </label>

        <button type="submit" className="btn btn-primary" disabled={!selected}>
          Salvar preço
        </button>
      </div>

      {results.length > 0 && (
        <ul className="search-results" aria-label="Produtos encontrados">
          {results.map((product) => (
            <li key={product.id}>
              <button type="button" className="search-item" onClick={() => pick(product)}>
                <span>
                  <strong>{product.name}</strong>
                  <small className="muted">
                    {product.code}
                    {product.has_rule ? " · já tem preço especial (será atualizado)" : ""}
                  </small>
                </span>
                <span className="search-right">
                  <strong className="mono">{brl(product.price_cents)}</strong>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <p className="muted small" aria-live="polite">
          {preview
            ? `Preço final para este cliente: ${brl(preview.priceCents)} (catálogo ${brl(
                preview.basePriceCents,
              )}).`
            : "Informe o valor para ver o preço final."}{" "}
          <button type="button" className="gf-link-btn small" onClick={clear}>
            Trocar produto
          </button>
        </p>
      )}
    </form>
  );
}
