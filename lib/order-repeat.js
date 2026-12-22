// Repetir pedido em 1 clique — v1.20.0, ADR-023.
//
// Do pedido de origem só saem produtos, quantidades e condições (pagamento, vendedor,
// frete e serviços). O preço nunca é copiado: `createOrderCore` resolve cada item pela
// tabela atual (cliente, volume, catálogo), como em qualquer orçamento novo, e não mexe
// em estoque nem em parcelas. Observações ficam de fora: costumam valer só para a
// entrega original e aparecem no PDF do cliente.

import { loadLastValidOrder } from "./inactive-clients.js";
import { createOrderCore, loadCompanyProducts } from "./order-workflow.js";

const ERRORS = Object.freeze({
  not_found: "Pedido não encontrado.",
  no_order: "Este cliente ainda não tem pedido concluído para repetir.",
  client_inactive: "Este cliente está desativado. Reative o cadastro para repetir o pedido.",
  unavailable:
    "Nenhum item deste pedido está disponível no catálogo hoje. Nenhum orçamento foi criado.",
  failed: "Não foi possível repetir o pedido. Tente de novo em alguns segundos.",
});

export function repeatErrorMessage(reason) {
  return Object.hasOwn(ERRORS, reason) ? ERRORS[reason] : "";
}

const fail = (reason, error = ERRORS[reason]) => ({ ok: false, reason, error });

/**
 * Cria um orçamento novo com os itens de um pedido da empresa, a preços de hoje.
 * → { ok: true, id } | { ok: false, reason, error }
 */
export async function repeatOrderCore(db, { companyId, userId, orderId: rawOrderId, today }) {
  const orderId = Number(rawOrderId);
  if (!Number.isInteger(orderId) || orderId <= 0) return fail("not_found");

  const source = await db
    .prepare(
      `SELECT o.id, o.client_id, o.frete_cents, o.servicos_cents, o.payment_terms, o.vendedor_nome,
              o.comissao_pct, c.active AS client_active
         FROM orders o
         JOIN clients c ON c.id = o.client_id AND c.company_id = o.company_id
        WHERE o.id = ? AND o.company_id = ?`,
    )
    .bind(orderId, companyId)
    .first();
  if (!source) return fail("not_found");
  if (Number(source.client_active) !== 1) return fail("client_inactive");

  const { results } = await db
    .prepare(
      "SELECT product_id, description, quantity, unit_price_cents FROM order_items WHERE order_id = ? ORDER BY id",
    )
    .bind(orderId)
    .all();
  const lines = results ?? [];
  const products = await loadCompanyProducts(db, companyId, lines.map((line) => line.product_id));
  const isAvailable = (line) => Number(products.get(Number(line.product_id))?.active) === 1;
  const kept = lines.filter(isAvailable);
  if (kept.length === 0) return fail("unavailable");

  const freteCents = Number(source.frete_cents) || 0;
  const servicosCents = Number(source.servicos_cents) || 0;

  const result = await createOrderCore(db, {
    companyId,
    userId,
    clientId: source.client_id,
    items: kept.map((line) => ({ productId: line.product_id, quantity: line.quantity })),
    extras: {
      freteCents,
      servicosCents,
      paymentTerms: source.payment_terms,
      vendedorNome: source.vendedor_nome,
      comissaoPct: source.comissao_pct,
    },
    today,
    repeat: {
      fromOrderId: orderId,
      // `items` vem na mesma ordem de `kept`, já com o preço que será gravado.
      buildNotice: (items) => ({
        changed: items.flatMap((item, index) => {
          const fromCents = Number(kept[index].unit_price_cents);
          return item.price_cents === fromCents
            ? []
            : [{ name: item.name, fromCents, toCents: item.price_cents }];
        }),
        skipped: lines.filter((line) => !isAvailable(line)).map((line) => ({ name: line.description })),
        extrasCents: freteCents + servicosCents,
      }),
    },
  });
  return result.ok ? result : fail("failed", result.error);
}

/** Repete o último pedido efetivado do cliente (radar e ficha do cliente). */
export async function repeatLastOrderCore(db, { companyId, userId, clientId, today }) {
  const last = await loadLastValidOrder(db, { companyId, clientId });
  if (!last) return fail("no_order");
  return repeatOrderCore(db, { companyId, userId, orderId: last.lastOrderId, today });
}

/** Aviso gravado em `orders.repeat_notice` → objeto seguro para a tela, ou null. */
export function parseRepeatNotice(json) {
  if (!json) return null;
  try {
    const data = JSON.parse(json);
    return {
      changed: Array.isArray(data?.changed) ? data.changed : [],
      skipped: Array.isArray(data?.skipped) ? data.skipped : [],
      extrasCents: Number(data?.extrasCents) || 0,
    };
  } catch {
    return null;
  }
}
