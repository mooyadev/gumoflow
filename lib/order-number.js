// Numeração sequencial de pedidos por empresa, segura contra criações simultâneas.
//
// O número é calculado com MAX(number)+1 e gravado junto com os itens em um único
// `db.batch` (transação no D1). Se duas requisições calcularem o mesmo número, a
// restrição UNIQUE (company_id, number) derruba a segunda transação inteira — sem
// pedido nem itens pela metade — e aqui o número é recalculado e a gravação é
// repetida.

export const ORDER_NUMBER_MAX_ATTEMPTS = 5;

const NEXT_NUMBER_SQL = "SELECT COALESCE(MAX(number), 0) + 1 AS n FROM orders WHERE company_id = ?";

/** Erro de chave única no número do pedido (D1/SQLite). */
export function isOrderNumberConflict(error) {
  const text = String(error?.message ?? error ?? "");
  if (!/UNIQUE constraint failed/i.test(text)) return false;
  return /orders\.number/i.test(text);
}

export async function nextOrderNumber(db, companyId) {
  const row = await db.prepare(NEXT_NUMBER_SQL).bind(companyId).first();
  return Number(row?.n ?? 1);
}

/**
 * Grava um pedido novo com número sequencial, repetindo em caso de conflito.
 * `buildStatements(number)` devolve as instruções do batch (pedido + itens).
 * Devolve o número usado.
 */
export async function insertOrderWithNumber(
  db,
  companyId,
  buildStatements,
  { maxAttempts = ORDER_NUMBER_MAX_ATTEMPTS } = {},
) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const number = await nextOrderNumber(db, companyId);
    try {
      await db.batch(buildStatements(number));
      return number;
    } catch (error) {
      if (!isOrderNumberConflict(error)) throw error;
      lastError = error;
    }
  }
  const failure = new Error(
    "Muitos pedidos foram criados ao mesmo tempo. Tente salvar de novo em alguns segundos.",
  );
  failure.cause = lastError;
  throw failure;
}
