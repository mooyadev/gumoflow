"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { brl } from "@/lib/format";
import { photoUrl } from "@/lib/photo";
import { createClientQuick, createOrder, updateOrder } from "../actions";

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

  const total = items.reduce((sum, item) => sum + item.price_cents * item.quantity, 0);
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

  function addItem(product) {
    setItems((current) => {
      const found = current.find((item) => item.id === product.id);
      if (found) {
        return current.map((item) =>
          item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item,
        );
      }
      return [...current, { ...product, quantity: 1 }];
    });
    setQuery("");
  }

  function setQuantity(id, value) {
    const quantity = Math.max(1, Number(value) || 1);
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
    startTransition(async () => {
      const payload = {
        clientId: Number(clientId) || 0,
        items: items.map((item) => ({ productId: item.id, quantity: item.quantity })),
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
                    <strong>{brl(product.price_cents)}</strong>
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
            {items.map((item) => (
              <div key={item.id} className="item">
                <Thumb product={item} className="thumb item-thumb" />
                <div className="item-main">
                  <strong>{item.name}</strong>
                  <span className="muted small">
                    {item.code} · {brl(item.price_cents)} / {item.unit} · estoque {item.stock}
                  </span>
                </div>
                <div className="qty">
                  <button
                    type="button"
                    onClick={() => setQuantity(item.id, item.quantity - 1)}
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
                    onClick={() => setQuantity(item.id, item.quantity + 1)}
                    aria-label="Aumentar"
                  >
                    +
                  </button>
                </div>
                <div className="item-total">{brl(item.price_cents * item.quantity)}</div>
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

        <div className="summary-line">
          <span className="muted">Itens</span>
          <span>{items.length}</span>
        </div>
        <div className="summary-total">
          <span>Total</span>
          <strong>{brl(total)}</strong>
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
