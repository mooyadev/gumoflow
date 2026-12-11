// Devolve os comandos que mudam o estoque e registram o movimento.
// Envie todos juntos com db.batch para que nada fique pela metade.
export function stockStatements({ productId, delta, reason, orderId = null, userId = null }) {
  return [
    {
      sql: "UPDATE products SET stock = stock + ? WHERE id = ?",
      params: [delta, productId],
    },
    {
      sql: "INSERT INTO stock_movements (product_id, delta, reason, order_id, created_by) VALUES (?, ?, ?, ?, ?)",
      params: [productId, delta, reason, orderId, userId],
    },
  ];
}
