// Regras de pedido (criar, editar e mudar status) com o banco injetado.
//
// Tudo aqui recebe `db` (D1 ou adaptador compatível) para poder ser testado com
// SQLite real. As Server Actions em app/(app)/pedidos/actions.js só cuidam de
// sessão, empresa ativa, revalidação e redirecionamento.
//
// Concorrência: cada mudança de status (e cada edição) roda em um único
// `db.batch` (transação no D1). A primeira instrução é uma guarda atômica
// `UPDATE orders ... WHERE id = ? AND company_id = ? AND status = ?` que grava um
// código aleatório em `orders.status_lock`. As instruções seguintes só têm efeito
// se `status_lock` ainda for esse código. Assim, dois cliques, duas abas ou duas
// pessoas ao mesmo tempo aplicam a mudança — e o estoque — uma única vez.

import { insertOrderWithNumber } from "./order-number.js";
import { normalizeOrderExtras, quoteValidUntil, todayInSaoPaulo } from "./order-commercial.js";
import { nextStatus } from "./status.js";
import { loadClientPricing, normalizeTiers, PRICE_SOURCES, resolveUnitPrice } from "./pricing.js";
import { normalizePaymentTerms, normalizeSalesInfo } from "./payment-terms.js";
import { ensureOrderInstallments, regenerateOrderInstallments } from "./receivables.js";

export const EDITABLE_STATUSES = Object.freeze(["orcamento", "aprovado"]);
export const CANCELLABLE_STATUSES = Object.freeze(["orcamento", "aprovado", "separacao", "enviado"]);
export const MAX_ORDER_LINES = 200;
export const MAX_LINE_QUANTITY = 1_000_000;

// O D1 aceita até 100 parâmetros por instrução; 1 fica para o company_id.
const IN_CHUNK = 90;

/** Transição permitida: a próxima etapa do fluxo ou cancelar antes da entrega. */
export function canTransition(from, to) {
  if (to === "cancelado") return CANCELLABLE_STATUSES.includes(from);
  return Boolean(from) && nextStatus(from) === to;
}

export function canEditOrder(status) {
  return EDITABLE_STATUSES.includes(status);
}

export function newStatusLock() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** `meta.changes` do D1 (ou `changes` do adaptador de testes). */
export function changesOf(result) {
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}

/**
 * Carrega os produtos da empresa em poucas consultas (`WHERE id IN (...)`),
 * em vez de uma consulta por item do pedido.
 */
export async function loadCompanyProducts(db, companyId, ids) {
  const unique = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  const map = new Map();
  for (let start = 0; start < unique.length; start += IN_CHUNK) {
    const chunk = unique.slice(start, start + IN_CHUNK);
    const marks = chunk.map(() => "?").join(", ");
    const { results } = await db
      .prepare(
        `SELECT id, name, unit, price_cents, active,
                (SELECT group_concat(f.min_qty || ':' || f.unit_price_cents)
                   FROM produto_faixas_preco f
                  WHERE f.company_id = products.company_id AND f.produto_id = products.id) AS tiers_csv
           FROM products
          WHERE company_id = ? AND id IN (${marks})`,
      )
      .bind(companyId, ...chunk)
      .all();
    for (const row of results ?? []) {
      // Faixas de atacado na mesma consulta (sem N+1), filtradas pela empresa.
      const { tiers_csv: csv, ...product } = row;
      product.tiers = normalizeTiers(
        String(csv ?? "")
          .split(",")
          .filter(Boolean)
          .map((pair) => {
            const [minQty, cents] = pair.split(":");
            return { min_qty: Number(minQty), unit_price_cents: Number(cents) };
          }),
      );
      map.set(Number(product.id), product);
    }
  }
  return map;
}

/**
 * Valida as linhas enviadas pela tela e monta os itens com preço resolvido no servidor.
 * Produto inativo só passa se já estava no pedido (`keepInactive`).
 *
 * Preço (ver lib/pricing.js): edição pontual (só com `canOverridePrice`) → regra do
 * produto para o cliente → desconto padrão do cliente → catálogo; a faixa de atacado
 * da quantidade vence quando é mais barata. Múltiplo de embalagem e pedido mínimo
 * são avisos na tela, não bloqueiam o pedido. O preço enviado pela
 * tela nunca é aceito sem `canOverridePrice`. `previousManual` (produto → centavos)
 * preserva o preço editado no pedido quando quem edita não pode mexer em preço.
 */
export function buildOrderLines(
  rawItems,
  products,
  { keepInactive = new Set(), pricing = null, canOverridePrice = false, previousManual = new Map() } = {},
) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("Adicione pelo menos um item.");
  }
  if (rawItems.length > MAX_ORDER_LINES) {
    throw new Error(`Um pedido aceita até ${MAX_ORDER_LINES} itens.`);
  }

  const items = [];
  let totalCents = 0;
  for (const raw of rawItems) {
    const quantity = Number(raw?.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_LINE_QUANTITY) {
      throw new Error("Quantidade inválida.");
    }
    const product = products.get(Number(raw?.productId));
    const isActive = Number(product?.active ?? 1) === 1;
    if (!product || (!isActive && !keepInactive.has(Number(product.id)))) {
      throw new Error("Um dos produtos não está mais disponível.");
    }
    const productId = Number(product.id);
    let override = canOverridePrice ? raw?.override ?? null : null;
    if (!canOverridePrice && previousManual.has(productId)) {
      override = { mode: "price", priceCents: previousManual.get(productId) };
    }
    const resolved = resolveUnitPrice({
      basePriceCents: Number(product.price_cents),
      rule: pricing?.rules?.[productId] ?? null,
      clientDefaultDiscountPct: pricing?.defaultDiscountPct ?? 0,
      override,
      tiers: product.tiers ?? [],
      quantity,
    });
    totalCents += resolved.priceCents * quantity;
    items.push({
      id: productId,
      name: product.name,
      unit: product.unit,
      price_cents: resolved.priceCents,
      list_price_cents: resolved.basePriceCents,
      discount_pct: resolved.discountPct,
      price_source: resolved.source,
      quantity,
    });
  }
  return { items, totalCents };
}

/**
 * Condição de pagamento, vendedor e comissão vindos da tela. Campos ausentes mantêm
 * o valor atual (`current`), para que uma edição sem esses campos não apague nada.
 * → { ok: true, payment: { paymentTerms, vendedorNome, comissaoPct } } | { ok: false, error }
 */
export function normalizeOrderPayment(raw = {}, current = {}) {
  const has = (key) => raw && Object.prototype.hasOwnProperty.call(raw, key);
  const paymentTerms = normalizePaymentTerms(has("paymentTerms") ? raw.paymentTerms : current.paymentTerms);
  if (!paymentTerms) return { ok: false, error: "Condição de pagamento inválida." };
  const checked = normalizeSalesInfo({
    vendedorNome: has("vendedorNome") ? raw.vendedorNome : current.vendedorNome,
    comissaoPct: has("comissaoPct") ? raw.comissaoPct : current.comissaoPct,
  });
  if (!checked.ok) return { ok: false, error: checked.error };
  return { ok: true, payment: { paymentTerms, ...checked.sales } };
}

function parsePositiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/**
 * Cria um orçamento novo com número sequencial por empresa.
 * `repeat` (lib/order-repeat.js): { fromOrderId, buildNotice(items) } grava o pedido de
 * origem e o aviso ao vendedor na mesma transação, a partir dos preços já resolvidos.
 */
export async function createOrderCore(
  db,
  { companyId, userId, clientId: rawClientId, items: rawItems, canOverridePrice = false, extras: rawExtras, today, repeat = null },
) {
  const clientId = parsePositiveId(rawClientId);
  if (!clientId) return { ok: false, error: "Escolha um cliente." };

  const client = await db
    .prepare("SELECT id FROM clients WHERE id = ? AND company_id = ? AND active = 1")
    .bind(clientId, companyId)
    .first();
  if (!client) return { ok: false, error: "Cliente não encontrado ou desativado." };

  const lines = Array.isArray(rawItems) ? rawItems : [];
  if (lines.length === 0) return { ok: false, error: "Adicione pelo menos um item." };

  // Frete, serviços, validade (padrão: 7 dias) e observações.
  const checked = normalizeOrderExtras(rawExtras ?? {}, { today: today ?? todayInSaoPaulo() });
  if (!checked.ok) return { ok: false, error: checked.error };
  const extras = checked.extras;
  const paymentChecked = normalizeOrderPayment(rawExtras ?? {});
  if (!paymentChecked.ok) return { ok: false, error: paymentChecked.error };
  const payment = paymentChecked.payment;

  try {
    const products = await loadCompanyProducts(
      db,
      companyId,
      lines.map((raw) => raw?.productId),
    );
    const pricing = await loadClientPricing(db, companyId, clientId);
    const built = buildOrderLines(lines, products, { pricing, canOverridePrice });
    const items = built.items;
    const totalCents = built.totalCents + extras.freteCents + extras.servicosCents;

    const repeatNotice = repeat ? JSON.stringify(repeat.buildNotice(items)) : null;

    const number = await insertOrderWithNumber(db, companyId, (number) => [
      db
        .prepare(
          `INSERT INTO orders (company_id, number, client_id, status, total_cents, created_by, valid_until, frete_cents, servicos_cents, observacoes, payment_terms, vendedor_nome, comissao_pct, repeated_from_order_id, repeat_notice)
           VALUES (?, ?, ?, 'orcamento', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          companyId,
          number,
          clientId,
          totalCents,
          userId ?? null,
          extras.validUntil,
          extras.freteCents,
          extras.servicosCents,
          extras.observacoes,
          payment.paymentTerms,
          payment.vendedorNome,
          payment.comissaoPct,
          repeat?.fromOrderId ?? null,
          repeatNotice,
        ),
      ...items.map((item) =>
        db
          .prepare(
            `INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents, price_source, list_price_cents, discount_pct)
             VALUES ((SELECT id FROM orders WHERE number = ? AND company_id = ?), ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            number,
            companyId,
            item.id,
            item.name,
            item.unit,
            item.quantity,
            item.price_cents,
            item.price_source,
            item.list_price_cents,
            item.discount_pct,
          ),
      ),
    ]);

    const saved = await db
      .prepare("SELECT id FROM orders WHERE number = ? AND company_id = ?")
      .bind(number, companyId)
      .first();
    return { ok: true, id: Number(saved.id) };
  } catch (error) {
    return { ok: false, error: error?.message || "Não foi possível salvar o orçamento." };
  }
}

const NOT_EDITABLE_ERROR =
  "Este pedido já saiu do estoque e não pode ser editado. Use Duplicar para criar um novo.";

/**
 * Edita cliente e itens de um pedido que ainda não saiu para separação.
 * Preços vêm do banco e o total é recalculado no servidor. A guarda atômica
 * impede que a edição grave por cima de um pedido que avançou nesse meio tempo.
 */
export async function updateOrderCore(
  db,
  {
    companyId,
    orderId: rawOrderId,
    clientId: rawClientId,
    items: rawItems,
    canOverridePrice = false,
    extras: rawExtras,
    today,
    lock = newStatusLock(),
  },
) {
  const orderId = parsePositiveId(rawOrderId);
  const order = orderId
    ? await db
        .prepare(
          `SELECT id, status, client_id, created_at, valid_until, frete_cents, servicos_cents, observacoes,
                  payment_terms, vendedor_nome, comissao_pct
             FROM orders WHERE id = ? AND company_id = ?`,
        )
        .bind(orderId, companyId)
        .first()
    : null;
  if (!order) return { ok: false, error: "Pedido não encontrado." };
  if (!canEditOrder(order.status)) return { ok: false, error: NOT_EDITABLE_ERROR, reason: "status" };

  const clientId = parsePositiveId(rawClientId);
  if (!clientId) return { ok: false, error: "Escolha um cliente." };
  // Cliente desativado continua valendo se já é o cliente deste orçamento.
  const client = await db
    .prepare("SELECT id FROM clients WHERE id = ? AND company_id = ? AND (active = 1 OR id = ?)")
    .bind(clientId, companyId, order.client_id)
    .first();
  if (!client) return { ok: false, error: "Cliente não encontrado ou desativado." };

  const lines = Array.isArray(rawItems) ? rawItems : [];
  if (lines.length === 0) return { ok: false, error: "Adicione pelo menos um item." };

  // Sem `extras`, mantém frete, serviços, validade e observações gravados.
  let extras = {
    freteCents: Number(order.frete_cents) || 0,
    servicosCents: Number(order.servicos_cents) || 0,
    validUntil: order.valid_until ?? null,
    observacoes: order.observacoes ?? null,
  };
  if (rawExtras) {
    // Uma validade já gravada (mesmo vencida) pode ser mantida ao editar.
    const checked = normalizeOrderExtras(rawExtras, {
      today: today ?? todayInSaoPaulo(),
      minDate: quoteValidUntil(order),
    });
    if (!checked.ok) return { ok: false, error: checked.error };
    extras = checked.extras;
  }
  const paymentChecked = normalizeOrderPayment(rawExtras ?? {}, {
    paymentTerms: order.payment_terms,
    vendedorNome: order.vendedor_nome,
    comissaoPct: order.comissao_pct,
  });
  if (!paymentChecked.ok) return { ok: false, error: paymentChecked.error };
  const payment = paymentChecked.payment;

  try {
    const { results: previous } = await db
      .prepare("SELECT product_id, unit_price_cents, price_source FROM order_items WHERE order_id = ?")
      .bind(orderId)
      .all();
    const keepInactive = new Set((previous ?? []).map((row) => Number(row.product_id)));
    const previousManual = new Map(
      (previous ?? [])
        .filter((row) => row.price_source === PRICE_SOURCES.MANUAL)
        .map((row) => [Number(row.product_id), Number(row.unit_price_cents)]),
    );
    const products = await loadCompanyProducts(
      db,
      companyId,
      lines.map((raw) => raw?.productId),
    );
    const pricing = await loadClientPricing(db, companyId, clientId);
    const built = buildOrderLines(lines, products, {
      keepInactive,
      pricing,
      canOverridePrice,
      previousManual,
    });
    const items = built.items;
    const totalCents = built.totalCents + extras.freteCents + extras.servicosCents;

    // O aceite do cliente vale para a versão que ele viu: editar o orçamento o apaga (ADR-022).
    const lockGuard = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND status_lock = ?)";
    const results = await db.batch([
      db
        .prepare(
          `UPDATE orders
              SET client_id = ?, total_cents = ?, valid_until = ?, frete_cents = ?, servicos_cents = ?,
                  observacoes = ?, payment_terms = ?, vendedor_nome = ?, comissao_pct = ?,
                  client_approved_at = CASE WHEN status = 'orcamento' THEN NULL ELSE client_approved_at END,
                  client_approved_by = CASE WHEN status = 'orcamento' THEN NULL ELSE client_approved_by END,
                  client_approved_note = CASE WHEN status = 'orcamento' THEN NULL ELSE client_approved_note END,
                  client_approved_ip_hash = CASE WHEN status = 'orcamento' THEN NULL ELSE client_approved_ip_hash END,
                  status_lock = ?, updated_at = datetime('now')
            WHERE id = ? AND company_id = ? AND status IN ('orcamento', 'aprovado')`,
        )
        .bind(
          clientId,
          totalCents,
          extras.validUntil,
          extras.freteCents,
          extras.servicosCents,
          extras.observacoes,
          payment.paymentTerms,
          payment.vendedorNome,
          payment.comissaoPct,
          lock,
          orderId,
          companyId,
        ),
      db.prepare(`DELETE FROM order_items WHERE order_id = ? AND ${lockGuard}`).bind(orderId, orderId, lock),
      ...items.map((item) =>
        db
          .prepare(
            `INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents, price_source, list_price_cents, discount_pct)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${lockGuard}`,
          )
          .bind(
            orderId,
            item.id,
            item.name,
            item.unit,
            item.quantity,
            item.price_cents,
            item.price_source,
            item.list_price_cents,
            item.discount_pct,
            orderId,
            lock,
          ),
      ),
    ]);

    if (changesOf(results?.[0]) !== 1) {
      return { ok: false, error: NOT_EDITABLE_ERROR, reason: "conflict" };
    }
    // Pedido já confirmado: as parcelas acompanham o novo total/condição, desde que
    // nenhuma tenha sido paga (o recebido nunca é reescrito).
    let installments = null;
    if (order.status === "aprovado") {
      installments = await regenerateOrderInstallments(db, {
        companyId,
        orderId,
        today: today ?? todayInSaoPaulo(),
      });
    }
    return { ok: true, id: orderId, installmentsKept: installments?.reason === "paid" };
  } catch (error) {
    return { ok: false, error: error?.message || "Não foi possível salvar as alterações." };
  }
}

/**
 * Muda o status de um pedido aplicando o estoque uma única vez.
 *
 * - `separacao`: baixa o total de cada produto do pedido. A própria guarda confere,
 *   na mesma transação, que há estoque para todos os produtos (somando linhas
 *   repetidas do mesmo produto).
 * - `cancelado`: devolve exatamente o que saiu do estoque por este pedido (saldo
 *   líquido em `stock_movements`). Pedido já cancelado ou entregue não cancela.
 *
 * Retorna `{ ok: true, status }` ou `{ ok: false, reason }` com reason em
 * `not_found`, `invalid_transition`, `stock` ou `conflict`.
 */
export async function changeOrderStatusCore(
  db,
  {
    companyId,
    orderId: rawOrderId,
    target,
    userId = null,
    lock = newStatusLock(),
    requireStock = false,
    today,
  },
) {
  const orderId = parsePositiveId(rawOrderId);
  const order = orderId
    ? await db
        .prepare("SELECT id, status FROM orders WHERE id = ? AND company_id = ?")
        .bind(orderId, companyId)
        .first()
    : null;
  if (!order) return { ok: false, reason: "not_found" };
  if (!canTransition(order.status, target)) {
    return { ok: false, reason: "invalid_transition", status: order.status };
  }

  // Separação baixa o estoque; a conversão de orçamento em pedido (`requireStock`)
  // só confere, na mesma instrução atômica, que há saldo para todos os itens.
  const checksStock = target === "separacao" || requireStock;
  const stockCheck =
    checksStock
      ? ` AND NOT EXISTS (
            SELECT 1
              FROM order_items oi
              JOIN products p ON p.id = oi.product_id
             WHERE oi.order_id = orders.id
             GROUP BY oi.product_id
            HAVING MAX(p.stock) < SUM(oi.quantity)
          )`
      : "";

  const lockGuard = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND status_lock = ?)";
  const statements = [
    db
      .prepare(
        `UPDATE orders
            SET status = ?, status_lock = ?, updated_at = datetime('now')
          WHERE id = ? AND company_id = ? AND status = ?${stockCheck}`,
      )
      .bind(target, lock, orderId, companyId, order.status),
  ];

  if (target === "separacao") {
    statements.push(
      db
        .prepare(
          `UPDATE products
              SET stock = stock - (
                SELECT SUM(oi.quantity) FROM order_items oi
                 WHERE oi.order_id = ? AND oi.product_id = products.id
              )
            WHERE company_id = ?
              AND id IN (SELECT product_id FROM order_items WHERE order_id = ? AND product_id IS NOT NULL)
              AND ${lockGuard}`,
        )
        .bind(orderId, companyId, orderId, orderId, lock),
      db
        .prepare(
          `INSERT INTO stock_movements (product_id, delta, reason, order_id, created_by)
           SELECT oi.product_id, -SUM(oi.quantity), 'Separação de pedido', ?, ?
             FROM order_items oi
            WHERE oi.order_id = ? AND oi.product_id IS NOT NULL AND ${lockGuard}
            GROUP BY oi.product_id`,
        )
        .bind(orderId, userId, orderId, orderId, lock),
    );
  } else if (target === "cancelado") {
    // A atualização do estoque vem antes do registro do movimento: as duas
    // instruções leem o saldo líquido do pedido em stock_movements.
    statements.push(
      db
        .prepare(
          `UPDATE products
              SET stock = stock - (
                SELECT SUM(m.delta) FROM stock_movements m
                 WHERE m.order_id = ? AND m.product_id = products.id
              )
            WHERE company_id = ?
              AND id IN (
                SELECT product_id FROM stock_movements
                 WHERE order_id = ?
                 GROUP BY product_id
                HAVING SUM(delta) < 0
              )
              AND ${lockGuard}`,
        )
        .bind(orderId, companyId, orderId, orderId, lock),
      db
        .prepare(
          `INSERT INTO stock_movements (product_id, delta, reason, order_id, created_by)
           SELECT product_id, -SUM(delta), 'Estorno de cancelamento', ?, ?
             FROM stock_movements
            WHERE order_id = ? AND ${lockGuard}
            GROUP BY product_id
           HAVING SUM(delta) < 0`,
        )
        .bind(orderId, userId, orderId, orderId, lock),
      // Parcelas em aberto deixam de existir; as já pagas ficam como histórico.
      db
        .prepare(
          `DELETE FROM pedido_parcelas
            WHERE pedido_id = ? AND company_id = ? AND status <> 'pago' AND ${lockGuard}`,
        )
        .bind(orderId, companyId, orderId, lock),
    );
  }

  const results = await db.batch(statements);
  if (changesOf(results?.[0]) === 1) {
    // Pedido confirmado: gera as parcelas da condição de pagamento (idempotente).
    if (target === "aprovado") {
      await ensureOrderInstallments(db, { companyId, orderId, today: today ?? todayInSaoPaulo() });
    }
    return { ok: true, status: target };
  }

  // Nada mudou: outra requisição avançou o pedido ou faltou estoque.
  const current = await db
    .prepare("SELECT status FROM orders WHERE id = ? AND company_id = ?")
    .bind(orderId, companyId)
    .first();
  if (checksStock && current?.status === order.status) {
    return { ok: false, reason: "stock", status: current.status };
  }
  return { ok: false, reason: "conflict", status: current?.status ?? null };
}

/**
 * "Converter em Pedido": orçamento aberto → aprovado em 1 clique, com a mesma guarda
 * atômica de status e a checagem de saldo da separação (sem baixar o estoque).
 * → { ok: true } | { ok: false, reason: "not_found" | "not_quote" | "stock" | "conflict" }
 */
export async function convertQuoteToOrderCore(db, { companyId, orderId, userId = null, lock, today }) {
  const id = parsePositiveId(orderId);
  const order = id
    ? await db.prepare("SELECT status FROM orders WHERE id = ? AND company_id = ?").bind(id, companyId).first()
    : null;
  if (!order) return { ok: false, reason: "not_found" };
  if (order.status !== "orcamento") return { ok: false, reason: "not_quote", status: order.status };
  return changeOrderStatusCore(db, {
    companyId,
    orderId: id,
    target: "aprovado",
    userId,
    requireStock: true,
    today,
    ...(lock ? { lock } : {}),
  });
}
