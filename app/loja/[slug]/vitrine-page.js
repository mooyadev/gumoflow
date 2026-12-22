"use client";

import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { formatMoney } from "@/lib/format-money";
import { tierForQuantity, nextTierHint, suggestedQuantity } from "@/lib/pricing";
import { CarrinhoDrawer } from "./carrinho-drawer";

// ---------------------------------------------------------------------------
// Helpers de preço
// ---------------------------------------------------------------------------

function resolvedPrice(product, quantity) {
  const tier = tierForQuantity(product.tiers, quantity);
  if (tier && tier.unit_price_cents < product.price_cents) {
    return tier.unit_price_cents;
  }
  return product.price_cents;
}

// ---------------------------------------------------------------------------
// Card de produto
// ---------------------------------------------------------------------------

function ProdutoCard({ product, exibirPreco, onAdd }) {
  const [qty, setQty] = useState(() =>
    suggestedQuantity(1, { minQty: product.min_qty, packMultiple: product.pack_multiple }),
  );
  const [adding, setAdding] = useState(false);

  const unitPrice = resolvedPrice(product, qty);
  const nextTier = nextTierHint(product.tiers, qty, unitPrice);
  const lowStock = product.stock > 0 && product.stock <= product.min_stock;
  const photoSrc = `/produtos/${product.id}/foto`;

  function changeQty(delta) {
    setQty((prev) => {
      const pack = product.pack_multiple || 1;
      const min = product.min_qty || 1;
      if (delta > 0) {
        const next = prev % pack === 0 ? prev + pack : Math.ceil(prev / pack) * pack;
        return next;
      } else {
        const floor = suggestedQuantity(1, { minQty: min, packMultiple: pack });
        const down = prev % pack === 0 ? prev - pack : Math.floor(prev / pack) * pack;
        return Math.max(floor, down);
      }
    });
  }

  function handleAdd() {
    setAdding(true);
    onAdd({ product, quantity: qty, unitPrice });
    setTimeout(() => setAdding(false), 600);
  }

  return (
    <div className="gf-vitrine-card">
      <div className="gf-vitrine-card-photo">
        <img
          src={photoSrc}
          alt={product.name}
          loading="lazy"
          onError={(e) => { e.currentTarget.style.display = "none"; }}
        />
      </div>
      <div className="gf-vitrine-card-body">
        <p className="gf-vitrine-card-name">{product.name}</p>
        {product.code && <p className="gf-vitrine-card-sku muted small">{product.code}</p>}
        {product.descricao && (
          <p className="gf-vitrine-card-desc muted small">{product.descricao}</p>
        )}
        {lowStock && (
          <span className="badge badge-warn gf-vitrine-badge-stock">Estoque baixo</span>
        )}
        {product.tiers.length > 0 && (
          <span className="badge gf-vitrine-badge-atacado">
            Atacado a partir de {product.tiers[0].min_qty} {product.unit}
          </span>
        )}

        {exibirPreco ? (
          <p className="gf-vitrine-price">
            {formatMoney(unitPrice)}
            <span className="gf-vitrine-unit muted small"> / {product.unit}</span>
          </p>
        ) : (
          <p className="gf-vitrine-price muted">Sob consulta</p>
        )}

        {nextTier && (
          <p className="muted small gf-vitrine-tier-hint">
            Leve +{nextTier.addQty} para {formatMoney(nextTier.priceCents)}/{product.unit}
          </p>
        )}

        <div className="gf-vitrine-qty-row">
          <button
            type="button"
            className="btn btn-sm gf-qty-btn"
            onClick={() => changeQty(-1)}
            aria-label={`Diminuir quantidade de ${product.name}`}
          >
            −
          </button>
          <span className="gf-qty-value">{qty}</span>
          <button
            type="button"
            className="btn btn-sm gf-qty-btn"
            onClick={() => changeQty(1)}
            aria-label={`Aumentar quantidade de ${product.name}`}
          >
            +
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm gf-add-btn"
            onClick={handleAdd}
            disabled={adding}
          >
            {adding ? "✓" : "+ Adicionar"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vitrine principal
// ---------------------------------------------------------------------------

export function VitrinePage({ company, products, slug }) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("Todos");
  const [cart, setCart] = useState([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const debounceRef = useRef(null);

  // Debounce da busca: 300ms.
  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(debounceRef.current);
  }, [query]);

  const categories = useMemo(() => {
    const cats = [...new Set(products.map((p) => p.category))].sort();
    return ["Todos", ...cats];
  }, [products]);

  const filtered = useMemo(() => {
    const q = debouncedQuery.toLowerCase();
    return products.filter((p) => {
      const matchCat = categoryFilter === "Todos" || p.category === categoryFilter;
      const matchQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.code && p.code.toLowerCase().includes(q));
      return matchCat && matchQ;
    });
  }, [products, categoryFilter, debouncedQuery]);

  const handleAdd = useCallback(({ product, quantity, unitPrice }) => {
    setCart((prev) => {
      const idx = prev.findIndex((item) => item.product.id === product.id);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], quantity: updated[idx].quantity + quantity, unitPrice };
        return updated;
      }
      return [...prev, { product, quantity, unitPrice }];
    });
  }, []);

  const totalCents = cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);

  const waUrl = company.whatsapp
    ? `https://wa.me/55${company.whatsapp}`
    : null;

  return (
    <div className="gf-vitrine-root">
      {/* Cabeçalho */}
      <header className="gf-vitrine-header">
        <div className="gf-vitrine-header-inner">
          {company.hasLogo && (
            <img
              className="gf-vitrine-logo"
              src={`/empresa/logo?id=${company.id}`}
              alt={`Logo de ${company.name}`}
            />
          )}
          <div>
            <h1 className="gf-vitrine-company-name">{company.name}</h1>
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noreferrer"
                className="gf-vitrine-wa-link muted small"
              >
                WhatsApp
              </a>
            )}
          </div>
        </div>
      </header>

      {/* Busca */}
      <div className="gf-vitrine-search-row">
        <input
          type="search"
          className="input"
          placeholder="Buscar produto ou SKU…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Buscar produtos"
        />
      </div>

      {/* Filtro por categoria */}
      <div className="gf-vitrine-cats" role="group" aria-label="Filtrar por categoria">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            className={`gf-cat-chip${categoryFilter === cat ? " active" : ""}`}
            onClick={() => setCategoryFilter(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Grid de produtos */}
      {filtered.length === 0 ? (
        <p className="muted" style={{ padding: "2rem 0", textAlign: "center" }}>
          Nenhum produto encontrado.
        </p>
      ) : (
        <div className="gf-vitrine-grid">
          {filtered.map((product) => (
            <ProdutoCard
              key={product.id}
              product={product}
              exibirPreco={company.catalogoExibirPreco}
              onAdd={handleAdd}
            />
          ))}
        </div>
      )}

      {/* Barra flutuante do carrinho */}
      {totalItems > 0 && (
        <div className="gf-vitrine-cart-bar" role="complementary" aria-label="Carrinho">
          <div className="gf-vitrine-cart-bar-inner">
            <span>
              <strong>{totalItems}</strong> {totalItems === 1 ? "item" : "itens"}
              {company.catalogoExibirPreco && (
                <> · {formatMoney(totalCents)}</>
              )}
            </span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setDrawerOpen(true)}
            >
              Ver carrinho →
            </button>
          </div>
        </div>
      )}

      {/* Drawer do carrinho */}
      {drawerOpen && (
        <CarrinhoDrawer
          cart={cart}
          setCart={setCart}
          company={company}
          slug={slug}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
