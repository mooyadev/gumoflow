"use client";

import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { formatMoney } from "@/lib/format-money";
import { addToCart, cartTotalCents, stepQuantity, storeUnitPrice } from "@/lib/loja-carrinho";
import { nextTierHint, suggestedQuantity } from "@/lib/pricing";
import { buildStoreWhatsAppUrl } from "@/lib/whatsapp";
import { CarrinhoDrawer } from "./carrinho-drawer";
import { CheckoutModal } from "./checkout-modal";
import { CheckIcon } from "@/components/icons";

// ---------------------------------------------------------------------------
// Card de produto
// ---------------------------------------------------------------------------

function ProdutoCard({ product, exibirPreco, onAdd }) {
  const [qty, setQty] = useState(() =>
    suggestedQuantity(1, { minQty: product.min_qty, packMultiple: product.pack_multiple }),
  );
  const [adding, setAdding] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);

  const unitPrice = storeUnitPrice(product, qty);
  const nextTier = exibirPreco ? nextTierHint(product.tiers, qty, unitPrice) : null;
  const lowStock = product.stock > 0 && product.stock <= product.min_stock;

  function handleAdd() {
    setAdding(true);
    onAdd(product, qty);
    setTimeout(() => setAdding(false), 600);
  }

  return (
    <div className="gf-vitrine-card">
      <div className="gf-vitrine-card-photo">
        {product.photo_url && !photoFailed ? (
          <img src={product.photo_url} alt={product.name} loading="lazy" onError={() => setPhotoFailed(true)} />
        ) : (
          <span aria-hidden="true">{product.name.trim().charAt(0).toUpperCase() || "?"}</span>
        )}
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
            onClick={() => setQty((prev) => stepQuantity(product, prev, -1))}
            aria-label={`Diminuir quantidade de ${product.name}`}
          >
            −
          </button>
          <span className="gf-qty-value">{qty}</span>
          <button
            type="button"
            className="btn btn-sm gf-qty-btn"
            onClick={() => setQty((prev) => stepQuantity(product, prev, 1))}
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
            {adding ? <><CheckIcon /> Adicionado</> : "+ Adicionar"}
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
  const [checkoutOpen, setCheckoutOpen] = useState(false);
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

  const handleAdd = useCallback((product, quantity) => {
    setCart((prev) => addToCart(prev, product, quantity));
  }, []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const closeCheckout = useCallback(() => setCheckoutOpen(false), []);

  const totalCents = cartTotalCents(cart);
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);

  const waUrl = buildStoreWhatsAppUrl(company.whatsapp);

  return (
    <div className="gf-vitrine-root">
      {/* Cabeçalho */}
      <header className="gf-vitrine-header">
        <div className="gf-vitrine-header-inner">
          {company.logoUrl && (
            <img
              className="gf-vitrine-logo"
              src={company.logoUrl}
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

      {drawerOpen && (
        <CarrinhoDrawer
          cart={cart}
          setCart={setCart}
          exibirPreco={company.catalogoExibirPreco}
          onClose={closeDrawer}
          onCheckout={() => {
            setDrawerOpen(false);
            setCheckoutOpen(true);
          }}
        />
      )}

      {/* Fora da gaveta: esvaziar o carrinho ao enviar não pode fechar a confirmação. */}
      {checkoutOpen && (
        <CheckoutModal
          cart={cart}
          company={company}
          slug={slug}
          onClose={closeCheckout}
          onSuccess={() => setCart([])}
        />
      )}
    </div>
  );
}
