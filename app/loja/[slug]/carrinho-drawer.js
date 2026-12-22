"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/format-money";
import { tierForQuantity, nextTierHint, suggestedQuantity } from "@/lib/pricing";
import { CheckoutModal } from "./checkout-modal";

function resolvedPrice(product, quantity) {
  const tier = tierForQuantity(product.tiers, quantity);
  if (tier && tier.unit_price_cents < product.price_cents) {
    return tier.unit_price_cents;
  }
  return product.price_cents;
}

function LineItem({ item, exibirPreco, onChange, onRemove }) {
  const { product, quantity } = item;
  const unitPrice = resolvedPrice(product, quantity);
  const nextTier = nextTierHint(product.tiers, quantity, unitPrice);

  function changeQty(delta) {
    const pack = product.pack_multiple || 1;
    const min = product.min_qty || 1;
    if (delta > 0) {
      const next = quantity % pack === 0 ? quantity + pack : Math.ceil(quantity / pack) * pack;
      onChange({ ...item, quantity: next, unitPrice: resolvedPrice(product, next) });
    } else {
      const floor = suggestedQuantity(1, { minQty: min, packMultiple: pack });
      const down = quantity % pack === 0 ? quantity - pack : Math.floor(quantity / pack) * pack;
      const newQty = Math.max(floor, down);
      onChange({ ...item, quantity: newQty, unitPrice: resolvedPrice(product, newQty) });
    }
  }

  return (
    <div className="gf-carrinho-item">
      <div className="gf-carrinho-item-info">
        <span className="gf-carrinho-item-name">{product.name}</span>
        {exibirPreco && (
          <span className="gf-carrinho-item-price muted small">
            {formatMoney(unitPrice)} / {product.unit}
          </span>
        )}
        {nextTier && (
          <span className="muted small">
            Leve +{nextTier.addQty} para {formatMoney(nextTier.priceCents)}/{product.unit}
          </span>
        )}
      </div>
      <div className="gf-carrinho-item-controls">
        <button
          type="button"
          className="btn btn-sm gf-qty-btn"
          onClick={() => changeQty(-1)}
          aria-label={`Diminuir quantidade de ${product.name}`}
        >
          −
        </button>
        <span className="gf-qty-value">{quantity}</span>
        <button
          type="button"
          className="btn btn-sm gf-qty-btn"
          onClick={() => changeQty(1)}
          aria-label={`Aumentar quantidade de ${product.name}`}
        >
          +
        </button>
        {exibirPreco && (
          <span className="gf-carrinho-item-subtotal">
            {formatMoney(unitPrice * quantity)}
          </span>
        )}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => onRemove(product.id)}
          aria-label={`Remover ${product.name}`}
        >
          ×
        </button>
      </div>
    </div>
  );
}

export function CarrinhoDrawer({ cart, setCart, company, slug, onClose }) {
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const totalCents = cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);

  function handleChange(updated) {
    setCart((prev) =>
      prev.map((item) => (item.product.id === updated.product.id ? updated : item)),
    );
  }

  function handleRemove(productId) {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  }

  if (cart.length === 0) {
    onClose();
    return null;
  }

  return (
    <>
      {/* Overlay */}
      <div
        className="gf-drawer-overlay"
        onClick={onClose}
        role="presentation"
        aria-hidden="true"
      />

      <aside className="gf-carrinho-drawer" role="complementary" aria-label="Carrinho">
        <div className="gf-carrinho-drawer-header">
          <h2>Carrinho</h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Fechar carrinho">
            ×
          </button>
        </div>

        <div className="gf-carrinho-drawer-items">
          {cart.map((item) => (
            <LineItem
              key={item.product.id}
              item={item}
              exibirPreco={company.catalogoExibirPreco}
              onChange={handleChange}
              onRemove={handleRemove}
            />
          ))}
        </div>

        {company.catalogoExibirPreco && (
          <div className="gf-carrinho-total">
            <span>Total</span>
            <strong>{formatMoney(totalCents)}</strong>
          </div>
        )}

        <div className="gf-carrinho-actions">
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => setCheckoutOpen(true)}
          >
            Finalizar pedido
          </button>
        </div>
      </aside>

      {checkoutOpen && (
        <CheckoutModal
          cart={cart}
          company={company}
          slug={slug}
          onClose={() => setCheckoutOpen(false)}
          onSuccess={() => {
            setCart([]);
            onClose();
          }}
        />
      )}
    </>
  );
}
