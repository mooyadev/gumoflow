"use client";

import { formatMoney } from "@/lib/format-money";
import { cartTotalCents, setCartQuantity, stepQuantity, storeUnitPrice } from "@/lib/loja-carrinho";
import { nextTierHint } from "@/lib/pricing";
import { useOverlay } from "./use-overlay";

function LineItem({ item: { product, quantity }, exibirPreco, onQuantity, onRemove }) {
  const unitPrice = storeUnitPrice(product, quantity);
  const nextTier = exibirPreco ? nextTierHint(product.tiers, quantity, unitPrice) : null;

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
          onClick={() => onQuantity(stepQuantity(product, quantity, -1))}
          aria-label={`Diminuir quantidade de ${product.name}`}
        >
          −
        </button>
        <span className="gf-qty-value">{quantity}</span>
        <button
          type="button"
          className="btn btn-sm gf-qty-btn"
          onClick={() => onQuantity(stepQuantity(product, quantity, 1))}
          aria-label={`Aumentar quantidade de ${product.name}`}
        >
          +
        </button>
        {exibirPreco && <span className="gf-carrinho-item-subtotal">{formatMoney(unitPrice * quantity)}</span>}
        <button
          type="button"
          className="btn btn-sm btn-ghost gf-carrinho-remove"
          onClick={onRemove}
          aria-label={`Remover ${product.name}`}
        >
          ×
        </button>
      </div>
    </div>
  );
}

export function CarrinhoDrawer({ cart, setCart, exibirPreco, onClose, onCheckout }) {
  useOverlay(onClose);

  function handleRemove(productId) {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
    if (cart.length === 1) onClose();
  }

  return (
    <>
      <div className="gf-drawer-overlay" onClick={onClose} role="presentation" aria-hidden="true" />

      <aside className="gf-carrinho-drawer" role="dialog" aria-modal="true" aria-label="Carrinho">
        <div className="gf-carrinho-drawer-header">
          <h2>Carrinho</h2>
          <button type="button" className="btn btn-sm btn-ghost gf-close-btn" onClick={onClose} aria-label="Fechar carrinho">
            ×
          </button>
        </div>

        <div className="gf-carrinho-drawer-items">
          {cart.map((item) => (
            <LineItem
              key={item.product.id}
              item={item}
              exibirPreco={exibirPreco}
              onQuantity={(quantity) => setCart((prev) => setCartQuantity(prev, item.product.id, quantity))}
              onRemove={() => handleRemove(item.product.id)}
            />
          ))}
        </div>

        <div className="gf-carrinho-footer">
          {exibirPreco && (
            <div className="gf-carrinho-total">
              <span>Total</span>
              <strong>{formatMoney(cartTotalCents(cart))}</strong>
            </div>
          )}
          <button type="button" className="btn btn-primary btn-block" onClick={onCheckout}>
            Finalizar pedido
          </button>
        </div>
      </aside>
    </>
  );
}
