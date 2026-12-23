"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { brl } from "@/lib/format";
import { photoUrl } from "@/lib/photo";
import {
  checkPackQuantity,
  nextTierHint,
  normalizeOverride,
  normalizePct,
  parseMoneyToCents,
  priceSourceLabel,
  resolveUnitPrice,
  stepQuantity,
  suggestedQuantity,
} from "@/lib/pricing";
import { defaultValidUntil, todayInSaoPaulo } from "@/lib/order-commercial";
import {
  DEFAULT_PAYMENT_TERMS,
  MAX_SELLER_NAME,
  PAYMENT_TERM_KEYS,
  PAYMENT_TERMS,
  paymentTermsSummary,
} from "@/lib/payment-terms";
import { createClientQuick, createOrder, getClientPricing, updateOrder } from "../actions";

const EMPTY_PRICING = { clientId: 0, defaultDiscountPct: 0, rules: {} };

function pctLabel(pct) {
  return `${Number(pct || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
}

function centsToInput(cents) {
  return (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
}

/** Preço da linha seguindo a precedência oficial (prévia; o servidor recalcula ao salvar). */
function priceFor(item, pricing) {
  return resolveUnitPrice({
    basePriceCents: item.base_price_cents,
    rule: pricing.rules?.[item.id] ?? null,
    clientDefaultDiscountPct: pricing.defaultDiscountPct,
    override: item.override,
    tiers: item.tiers ?? [],
    quantity: item.quantity ?? 1,
  });
}

function packOf(item) {
  return { minQty: item.min_qty ?? 1, packMultiple: item.pack_multiple ?? 1 };
}

/**
 * Uma única dica por linha (Chunking): primeiro embalagem/pedido mínimo, depois o
 * próximo degrau de atacado. Tudo é sugestão em 1 clique, nada trava o campo.
 */
function LineHint({ item, onSetQuantity }) {
  const unit = item.unit || "un";
  const pack = checkPackQuantity(item.quantity, packOf(item));
  if (!pack.ok) {
    const reason = pack.belowMin
      ? `Pedido mínimo: ${pack.minQty} ${unit}`
      : `Caixa com ${pack.packMultiple} ${unit}`;
    return (
      <p className="gf-line-hint is-warn small" role="status">
        <span>{reason}</span>
        <button
          type="button"
          className="gf-link-btn small"
          onClick={() => onSetQuantity(item.id, pack.suggestedQty)}
        >
          Ajustar para {pack.suggestedQty} {unit}
        </button>
      </p>
    );
  }
  const hint = nextTierHint(item.tiers, item.quantity, item.resolved.priceCents);
  if (!hint) return null;
  // Se a embalagem exige múltiplos, o degrau sugerido respeita a caixa.
  const target = suggestedQuantity(hint.minQty, packOf(item));
  return (
    <p className="gf-line-hint small">
      <button type="button" className="gf-link-btn small" onClick={() => onSetQuantity(item.id, target)}>
        Leve +{target - item.quantity} {unit} para {brl(hint.priceCents)}/{unit}
      </button>
    </p>
  );
}

function PriceBadge({ resolved }) {
  let detail =
    resolved.source === "catalog"
      ? "Preço base do catálogo"
      : `Catálogo ${brl(resolved.basePriceCents)}${
          resolved.discountPct > 0 ? ` · desconto ${pctLabel(resolved.discountPct)}` : ""
        }`;
  if (resolved.source === "volume") {
    detail = `Faixa a partir de ${resolved.tierMinQty} · melhor que ${priceSourceLabel(
      resolved.beatenSource,
    )} (${brl(resolved.beatenPriceCents)}) · ${detail}`;
  }
  return (
    <span className={`gf-price-badge is-${resolved.source}`} title={detail}>
      {priceSourceLabel(resolved.source)}
    </span>
  );
}

function LinePriceEditor({ item, resolved, onApply, onReset, onClose }) {
  const startMode = item.override?.mode === "discount_pct" ? "discount_pct" : "price";
  const [mode, setMode] = useState(startMode);
  const [value, setValue] = useState(
    startMode === "discount_pct"
      ? String(item.override.pct).replace(".", ",")
      : centsToInput(resolved.priceCents),
  );
  const [error, setError] = useState("");

  function apply() {
    const override =
      mode === "price"
        ? normalizeOverride({ mode: "price", priceCents: parseMoneyToCents(value) })
        : normalizeOverride({ mode: "discount_pct", pct: normalizePct(value) });
    if (!override) {
      setError(mode === "price" ? "Informe um preço válido." : "Informe um desconto de 0 a 100%.");
      return;
    }
    onApply(override);
  }

  return (
    <div className="gf-line-price-editor" role="group" aria-label={`Ajustar preço de ${item.name}`}>
      <div className="gf-seg" role="radiogroup" aria-label="Tipo de ajuste">
        <button
          type="button"
          role="radio"
          aria-checked={mode === "price"}
          className={mode === "price" ? "is-active" : ""}
          onClick={() => setMode("price")}
        >
          Preço (R$)
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === "discount_pct"}
          className={mode === "discount_pct" ? "is-active" : ""}
          onClick={() => setMode("discount_pct")}
        >
          Desconto (%)
        </button>
      </div>
      <input
        inputMode="decimal"
        className="mono"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            apply();
          }
        }}
        aria-label={mode === "price" ? "Preço unitário em reais" : "Desconto em porcentagem"}
        placeholder={mode === "price" ? "0,00" : "0"}
      />
      <button type="button" className="btn btn-sm btn-primary" onClick={apply}>
        Aplicar
      </button>
      {item.override && (
        <button type="button" className="btn btn-sm" onClick={onReset}>
          Voltar ao automático
        </button>
      )}
      <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
        Fechar
      </button>
      {error && <p className="alert small gf-line-price-error">{error}</p>}
      <p className="muted small gf-line-price-hint">
        Vale só para este pedido. O catálogo e a tabela do cliente não mudam.
      </p>
    </div>
  );
}

const EMPTY_CLIENT = { name: "", phone: "", document: "", address: "" };

function Thumb({ product, className = "thumb" }) {
  const src = photoUrl(product);
  if (!src) return <span className={`${className} blank`} aria-hidden="true" />;
  return <img className={className} src={src} alt="" loading="lazy" />;
}

export default function NewOrderForm({
  clients: initialClients,
  products,
  order = null,
  showMargin = false,
  canEditPrice = false,
  canSetCommission = false,
  defaultSeller = "",
}) {
  const router = useRouter();
  const editing = Boolean(order);
  const [clients, setClients] = useState(initialClients);
  const [clientId, setClientId] = useState(order ? String(order.clientId) : "");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState(order?.items ?? []);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [newClient, setNewClient] = useState(EMPTY_CLIENT);
  const [clientError, setClientError] = useState("");
  const [clientPending, startClientTransition] = useTransition();
  const [clientDone, setClientDone] = useState("");
  const [pricing, setPricing] = useState(EMPTY_PRICING);
  const [pricingLoading, setPricingLoading] = useState(false);
  // Validade, frete, serviços e observações do documento (v1.14.0).
  const [validUntil, setValidUntil] = useState(order?.validUntil || defaultValidUntil());
  const [freteInput, setFreteInput] = useState(order?.freteCents ? centsToInput(order.freteCents) : "");
  const [servicosInput, setServicosInput] = useState(
    order?.servicosCents ? centsToInput(order.servicosCents) : "",
  );
  const [observacoes, setObservacoes] = useState(order?.observacoes ?? "");
  const freteCents = freteInput.trim() ? parseMoneyToCents(freteInput) : 0;
  const servicosCents = servicosInput.trim() ? parseMoneyToCents(servicosInput) : 0;
  // Condição de pagamento (chips), vendedor e comissão (v1.15.0).
  const [paymentTerms, setPaymentTerms] = useState(order?.paymentTerms || DEFAULT_PAYMENT_TERMS);
  const [vendedorNome, setVendedorNome] = useState(order ? order.vendedorNome ?? "" : defaultSeller);
  const [comissaoInput, setComissaoInput] = useState(
    order?.comissaoPct ? String(order.comissaoPct).replace(".", ",") : "",
  );
  const comissaoPct = comissaoInput.trim() ? Number(comissaoInput.trim().replace(",", ".")) : 0;
  const comissaoInvalid = !Number.isFinite(comissaoPct) || comissaoPct < 0 || comissaoPct > 100;
  const extrasInvalid = freteCents === null || servicosCents === null;
  const [editingPriceId, setEditingPriceId] = useState(null);

  // Troca de cliente: carrega a tabela de preço dele e recalcula as linhas automáticas.
  useEffect(() => {
    const id = Number(clientId) || 0;
    if (!id) {
      setPricing(EMPTY_PRICING);
      return undefined;
    }
    let cancelled = false;
    setPricingLoading(true);
    getClientPricing(id)
      .then((result) => {
        if (!cancelled) setPricing(result ?? EMPTY_PRICING);
      })
      .catch(() => {
        if (!cancelled) setPricing(EMPTY_PRICING);
      })
      .finally(() => {
        if (!cancelled) setPricingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return [];
    return products
      .filter(
        (product) =>
          product.name.toLowerCase().includes(term) ||
          product.code.toLowerCase().includes(term) ||
          product.category.toLowerCase().includes(term),
      )
      .slice(0, 6);
  }, [query, products]);

  const pricedItems = useMemo(
    () => items.map((item) => ({ ...item, resolved: priceFor(item, pricing) })),
    [items, pricing],
  );
  const total = pricedItems.reduce((sum, item) => sum + item.resolved.priceCents * item.quantity, 0);
  const catalogTotal = pricedItems.reduce((sum, item) => sum + item.resolved.basePriceCents * item.quantity, 0);
  const savings = Math.max(0, catalogTotal - total);
  const marginInfo = useMemo(() => {
    if (!showMargin || items.length === 0 || total <= 0) return null;
    const costedCount = items.filter((item) => Number(item.cost_cents || 0) > 0).length;
    if (costedCount === 0) return null;
    const costCents = items.reduce(
      (sum, item) => sum + Number(item.cost_cents || 0) * item.quantity,
      0,
    );
    const profitCents = total - costCents;
    const pct = Math.round((profitCents / total) * 100);
    return { costCents, profitCents, pct, costedCount, totalCount: items.length };
  }, [showMargin, items, total]);

  function setOverride(id, override) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, override } : item)));
    setEditingPriceId(null);
  }

  function addItem(product) {
    setItems((current) => {
      const found = current.find((item) => item.id === product.id);
      if (found) {
        return current.map((item) =>
          item.id === product.id ? { ...item, quantity: stepQuantity(item.quantity, 1, packOf(item)) } : item,
        );
      }
      return [
        ...current,
        {
          ...product,
          base_price_cents: product.price_cents,
          override: null,
          // Já entra na quantidade válida (pedido mínimo / caixa fechada).
          quantity: suggestedQuantity(1, packOf(product)),
        },
      ];
    });
    setQuery("");
  }

  function setQuantity(id, value) {
    const quantity = Math.max(1, Math.floor(Number(value)) || 1);
    setItems((current) => current.map((item) => (item.id === id ? { ...item, quantity } : item)));
  }

  function removeItem(id) {
    setItems((current) => current.filter((item) => item.id !== id));
  }

  function submitClient(event) {
    event.preventDefault();
    setClientError("");
    setClientDone("");
    startClientTransition(async () => {
      const result = await createClientQuick(newClient);
      if (!result.ok) {
        setClientError(result.error);
        return;
      }
      setClients((current) =>
        [...current, result.client].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
      );
      setClientId(String(result.client.id));
      setNewClient(EMPTY_CLIENT);
      setClientDone(`${result.client.name} cadastrado e selecionado.`);
    });
  }

  function setClientField(field, value) {
    setNewClient((current) => ({ ...current, [field]: value }));
  }

  function save() {
    setError("");
    if (extrasInvalid) {
      setError("Confira os valores de frete e serviços (use números, ex.: 45,00).");
      return;
    }
    if (canSetCommission && comissaoInvalid) {
      setError("A comissão deve ficar entre 0% e 100%.");
      return;
    }
    startTransition(async () => {
      const payload = {
        clientId: Number(clientId) || 0,
        extras: {
          validUntil,
          freteCents,
          servicosCents,
          observacoes,
          paymentTerms,
          vendedorNome,
          // Comissão é definida pelo dono; para os demais o servidor mantém a gravada.
          ...(canSetCommission ? { comissaoPct } : {}),
        },
        items: items.map((item) => ({
          productId: item.id,
          quantity: item.quantity,
          ...(canEditPrice && item.override ? { override: item.override } : {}),
        })),
      };
      const result = editing ? await updateOrder(order.id, payload) : await createOrder(payload);
      if (result.ok) router.push(`/pedidos/${result.id}`);
      else setError(result.error);
    });
  }

  return (
    <div className="order-grid">
      <section className="card">
        <h2>Itens</h2>

        <div className="search-box">
          <input
            type="search"
            placeholder="Buscar por nome, código ou categoria"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Buscar produto"
          />
        </div>

        {results.length > 0 && (
          <ul className="search-results">
            {results.map((product) => (
              <li key={product.id}>
                <button type="button" className="search-item" onClick={() => addItem(product)}>
                  <Thumb product={product} />
                  <span>
                    <strong>{product.name}</strong>
                    <small className="muted">
                      {product.code} · {product.category}
                    </small>
                  </span>
                  <span className="search-right">
                    {(() => {
                      const preview = priceFor(
                        { id: product.id, base_price_cents: product.price_cents, override: null },
                        pricing,
                      );
                      return preview.source === "catalog" ? (
                        <strong>{brl(product.price_cents)}</strong>
                      ) : (
                        <strong title={`Catálogo ${brl(product.price_cents)}`}>
                          {brl(preview.priceCents)}
                        </strong>
                      );
                    })()}
                    <small className="muted">estoque {product.stock}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {items.length === 0 ? (
          <p className="empty-note">Nenhum item ainda. Busque um produto acima.</p>
        ) : (
          <div className="items">
            {pricedItems.map((item) => (
              <div key={item.id} className="item gf-order-line">
                <Thumb product={item} className="thumb item-thumb" />
                <div className="item-main">
                  <strong>{item.name}</strong>
                  <span className="muted small gf-line-meta">
                    <span>{item.code}</span>
                    <span aria-hidden="true">·</span>
                    {item.resolved.priceCents !== item.resolved.basePriceCents && (
                      <s className="gf-line-base" aria-label={`Preço do catálogo ${brl(item.resolved.basePriceCents)}`}>
                        {brl(item.resolved.basePriceCents)}
                      </s>
                    )}
                    <span className="mono gf-line-price">
                      {brl(item.resolved.priceCents)} / {item.unit}
                    </span>
                    {item.resolved.discountPct > 0 && (
                      <span className="gf-line-discount">−{pctLabel(item.resolved.discountPct)}</span>
                    )}
                    <PriceBadge resolved={item.resolved} />
                    {item.resolved.source === "volume" && (
                      <span className="gf-line-saving">
                        economia de {brl((item.resolved.beatenPriceCents - item.resolved.priceCents) * item.quantity)}
                        {item.resolved.beatenSource !== "catalog"
                          ? ` vs ${priceSourceLabel(item.resolved.beatenSource).toLowerCase()}`
                          : ""}
                      </span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>estoque {item.stock}</span>
                  </span>
                  <LineHint item={item} onSetQuantity={setQuantity} />
                  {canEditPrice && editingPriceId !== item.id && (
                    <button
                      type="button"
                      className="gf-link-btn small"
                      onClick={() => setEditingPriceId(item.id)}
                      aria-label={`Ajustar preço de ${item.name}`}
                    >
                      Ajustar preço
                    </button>
                  )}
                  {canEditPrice && editingPriceId === item.id && (
                    <LinePriceEditor
                      item={item}
                      resolved={item.resolved}
                      onApply={(override) => setOverride(item.id, override)}
                      onReset={() => setOverride(item.id, null)}
                      onClose={() => setEditingPriceId(null)}
                    />
                  )}
                </div>
                <div className="qty">
                  <button
                    type="button"
                    onClick={() => setQuantity(item.id, stepQuantity(item.quantity, -1, packOf(item)))}
                    aria-label="Diminuir"
                  >
                    −
                  </button>
                  <input
                    inputMode="numeric"
                    value={item.quantity}
                    onChange={(event) => setQuantity(item.id, event.target.value)}
                    aria-label={`Quantidade de ${item.name}`}
                  />
                  <button
                    type="button"
                    onClick={() => setQuantity(item.id, stepQuantity(item.quantity, 1, packOf(item)))}
                    aria-label="Aumentar"
                  >
                    +
                  </button>
                </div>
                <div className="item-total">{brl(item.resolved.priceCents * item.quantity)}</div>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => removeItem(item.id)}
                  aria-label={`Remover ${item.name}`}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <aside className="card summary">
        <h2>Resumo</h2>

        <label className="field">
          <span>Cliente</span>
          <select value={clientId} onChange={(event) => setClientId(event.target.value)}>
            <option value="">Selecione o cliente…</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>

        <details className="manage client-quick">
          <summary>+ Cadastrar cliente novo</summary>
          <form className="form-grid" onSubmit={submitClient}>
            <label className="field span-all">
              <span>Nome</span>
              <input
                name="name"
                value={newClient.name}
                onChange={(event) => setClientField("name", event.target.value)}
                placeholder="Ex.: Maria Souza"
                required
              />
            </label>
            <label className="field">
              <span>Telefone</span>
              <input
                name="phone"
                inputMode="tel"
                value={newClient.phone}
                onChange={(event) => setClientField("phone", event.target.value)}
                placeholder="(11) 99999-0000"
              />
            </label>
            <label className="field">
              <span>CPF/CNPJ</span>
              <input
                name="document"
                inputMode="numeric"
                value={newClient.document}
                onChange={(event) => setClientField("document", event.target.value)}
                placeholder="000.000.000-00"
              />
            </label>
            <label className="field span-all">
              <span>Endereço</span>
              <input
                name="address"
                value={newClient.address}
                onChange={(event) => setClientField("address", event.target.value)}
                placeholder="Rua, número, bairro, cidade"
              />
            </label>
            {clientError && <p className="alert span-all">{clientError}</p>}
            <div className="span-all">
              <button type="submit" className="btn btn-sm" disabled={clientPending}>
                {clientPending ? "Cadastrando…" : "Cadastrar e selecionar"}
              </button>
            </div>
          </form>
        </details>
        {clientDone && <p className="ok small">{clientDone}</p>}

        {clientId && (pricing.defaultDiscountPct > 0 || Object.keys(pricing.rules || {}).length > 0) && (
          <p className="gf-pricing-note small" aria-live="polite">
            Tabela do cliente aplicada
            {pricing.defaultDiscountPct > 0 ? ` · desconto padrão ${pctLabel(pricing.defaultDiscountPct)}` : ""}
            {Object.keys(pricing.rules || {}).length > 0
              ? ` · ${Object.keys(pricing.rules).length} ${
                  Object.keys(pricing.rules).length === 1 ? "preço especial" : "preços especiais"
                }`
              : ""}
          </p>
        )}
        {pricingLoading && <p className="muted small">Carregando preços do cliente…</p>}

        <label className="field">
          <span>Validade do orçamento</span>
          <input
            type="date"
            value={validUntil}
            min={todayInSaoPaulo() < validUntil ? todayInSaoPaulo() : validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
          />
        </label>

        <div className="field">
          <span id="gf-terms-label">Condição de pagamento</span>
          <div className="gf-terms-chips" role="radiogroup" aria-labelledby="gf-terms-label">
            {PAYMENT_TERM_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={paymentTerms === key}
                className={`gf-term-chip${paymentTerms === key ? " is-active" : ""}`}
                onClick={() => setPaymentTerms(key)}
              >
                {PAYMENT_TERMS[key].chip}
              </button>
            ))}
          </div>
          <small className="muted">
            {paymentTermsSummary(paymentTerms, total + (freteCents || 0) + (servicosCents || 0))}
            {paymentTerms !== DEFAULT_PAYMENT_TERMS ? " · parcelas geradas ao confirmar o pedido" : ""}
          </small>
        </div>

        <div className="form-grid">
          <label className="field">
            <span>Vendedor</span>
            <input
              value={vendedorNome}
              maxLength={MAX_SELLER_NAME}
              onChange={(event) => setVendedorNome(event.target.value)}
              placeholder="Quem fez a venda"
            />
          </label>
          {canSetCommission && (
            <label className="field">
              <span>Comissão (%)</span>
              <input
                inputMode="decimal"
                className="mono"
                value={comissaoInput}
                onChange={(event) => setComissaoInput(event.target.value)}
                placeholder="0"
                aria-invalid={comissaoInvalid}
              />
            </label>
          )}
        </div>

        <details className="gf-secondary" open={Boolean(order?.freteCents || order?.servicosCents || order?.observacoes)}>
          <summary>Frete, serviços e observações</summary>
          <div className="form-grid">
            <label className="field">
              <span>Frete (R$)</span>
              <input
                inputMode="decimal"
                className="mono"
                value={freteInput}
                onChange={(event) => setFreteInput(event.target.value)}
                placeholder="0,00"
                aria-invalid={freteCents === null}
              />
            </label>
            <label className="field">
              <span>Serviços (R$)</span>
              <input
                inputMode="decimal"
                className="mono"
                value={servicosInput}
                onChange={(event) => setServicosInput(event.target.value)}
                placeholder="0,00"
                aria-invalid={servicosCents === null}
              />
            </label>
            <label className="field span-all">
              <span>Observações (vão no PDF)</span>
              <textarea
                rows={3}
                maxLength={1000}
                value={observacoes}
                onChange={(event) => setObservacoes(event.target.value)}
                placeholder="Prazo de entrega, forma de pagamento, montagem…"
              />
            </label>
          </div>
        </details>

        <div className="summary-line">
          <span className="muted">Itens</span>
          <span>{items.length}</span>
        </div>
        {savings > 0 && (
          <div className="summary-line">
            <span className="muted">Descontos</span>
            <span className="mono">−{brl(savings)}</span>
          </div>
        )}
        {freteCents > 0 && (
          <div className="summary-line">
            <span className="muted">Frete</span>
            <span className="mono">{brl(freteCents)}</span>
          </div>
        )}
        {servicosCents > 0 && (
          <div className="summary-line">
            <span className="muted">Serviços</span>
            <span className="mono">{brl(servicosCents)}</span>
          </div>
        )}
        <div className="summary-total">
          <span>Total</span>
          <strong>{brl(total + (freteCents || 0) + (servicosCents || 0))}</strong>
        </div>

        {marginInfo && (
          <div className="gf-margin-summary">
            <div className="row-between">
              <span className="muted small">Margem estimada</span>
              <strong
                className={`gf-margin-summary-val${
                  marginInfo.pct <= 0 ? " is-danger" : marginInfo.pct < 20 ? " is-warn" : ""
                }`}
              >
                {marginInfo.pct}% · {brl(marginInfo.profitCents)}
              </strong>
            </div>
            {marginInfo.costedCount < marginInfo.totalCount && (
              <small className="muted">
                Considerando {marginInfo.costedCount} de {marginInfo.totalCount} itens com custo
                cadastrado.
              </small>
            )}
          </div>
        )}

        {error && <p className="alert">{error}</p>}

        <button type="button" className="btn btn-primary btn-block" onClick={save} disabled={pending}>
          {pending ? "Salvando…" : editing ? "Salvar alterações" : "Salvar orçamento"}
        </button>
        <p className="muted small">
          O orçamento não baixa o estoque. A baixa acontece quando o pedido entra em separação.
        </p>
      </aside>
    </div>
  );
}
