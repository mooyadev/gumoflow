// Carrinho da vitrine: contas puras, só para exibição. O preço que vale é o que o
// servidor recalcula em createCatalogoDraft.

import { tierForQuantity } from "./pricing.js";

/** Preço unitário na quantidade, ou null quando a loja é "Sob consulta". */
export function storeUnitPrice(product, quantity) {
  if (product.price_cents === null || product.price_cents === undefined) return null;
  const tier = tierForQuantity(product.tiers, quantity);
  return tier && tier.unit_price_cents < product.price_cents ? tier.unit_price_cents : product.price_cents;
}

export function addToCart(cart, product, quantity) {
  const current = cart.find((item) => item.product.id === product.id);
  if (!current) return [...cart, { product, quantity }];
  return setCartQuantity(cart, product.id, current.quantity + quantity);
}

export function setCartQuantity(cart, productId, quantity) {
  return cart.map((item) => (item.product.id === productId ? { ...item, quantity } : item));
}

export function cartTotalCents(cart) {
  return cart.reduce((sum, item) => sum + item.quantity * (storeUnitPrice(item.product, item.quantity) ?? 0), 0);
}

/** Próxima quantidade no passo da embalagem, sem descer do pedido mínimo. */
export function stepQuantity(product, quantity, delta) {
  const pack = product.pack_multiple || 1;
  if (delta > 0) return quantity % pack === 0 ? quantity + pack : Math.ceil(quantity / pack) * pack;
  const floor = Math.ceil(Math.max(1, product.min_qty || 1) / pack) * pack;
  const down = quantity % pack === 0 ? quantity - pack : Math.floor(quantity / pack) * pack;
  return Math.max(floor, down);
}
