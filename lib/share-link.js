// Link público do pedido (/p/[token]): criar, trocar, revogar e consultar.
//
// O token é longo e aleatório. "Revogar" apaga o token (o endereço antigo passa a
// dar 404) e "Gerar novo link" troca por outro. A página pública, o PDF público e
// a aprovação do cliente só respondem se a empresa do pedido não estiver arquivada.

import { changesOf } from "./order-workflow.js";

export function newShareToken() {
  const bytes = new Uint8Array(18);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/** Aceita só tokens no formato gerado aqui (evita consultas com lixo). */
export function normalizeShareToken(value) {
  const token = String(value ?? "").trim().toLowerCase();
  return /^[a-f0-9]{24,64}$/.test(token) ? token : "";
}

/**
 * Cria (ou troca) o token do pedido da empresa.
 * Com `onlyIfMissing`, mantém o link atual se ele já existir.
 */
export async function regenerateShareToken(
  db,
  { companyId, orderId: rawOrderId, onlyIfMissing = false, token = newShareToken() },
) {
  const orderId = parseId(rawOrderId);
  if (!orderId) return { ok: false, reason: "not_found" };

  const result = await db
    .prepare(
      `UPDATE orders SET share_token = ?
        WHERE id = ? AND company_id = ?${onlyIfMissing ? " AND share_token IS NULL" : ""}`,
    )
    .bind(token, orderId, companyId)
    .run();

  if (changesOf(result) === 1) return { ok: true, token };

  const order = await db
    .prepare("SELECT share_token FROM orders WHERE id = ? AND company_id = ?")
    .bind(orderId, companyId)
    .first();
  if (!order) return { ok: false, reason: "not_found" };
  return { ok: true, token: order.share_token };
}

/** Apaga o token: o link antigo para de funcionar na hora. */
export async function revokeShareToken(db, { companyId, orderId: rawOrderId }) {
  const orderId = parseId(rawOrderId);
  if (!orderId) return { ok: false, reason: "not_found" };
  const order = await db
    .prepare("SELECT id FROM orders WHERE id = ? AND company_id = ?")
    .bind(orderId, companyId)
    .first();
  if (!order) return { ok: false, reason: "not_found" };

  await db
    .prepare("UPDATE orders SET share_token = NULL WHERE id = ? AND company_id = ?")
    .bind(orderId, companyId)
    .run();
  return { ok: true };
}

const PUBLIC_ORDER_SQL = `SELECT o.id, o.number, o.status, o.total_cents, o.created_at, o.client_approved_at,
        o.share_token, o.company_id,
        c.name AS client_name,
        co.name AS company_name, co.mime AS company_mime, co.logo AS company_logo,
        co.theme_accent,
        co.pix_enabled, co.pix_key, co.pix_name, co.pix_city, co.pix_on_quote
   FROM orders o
   JOIN clients c ON c.id = o.client_id
   JOIN companies co ON co.id = o.company_id
  WHERE o.share_token = ? AND co.archived_at IS NULL`;

/** Pedido visível pelo link público, ou null (token inválido, revogado ou empresa arquivada). */
export async function findPublicOrder(db, rawToken) {
  const token = normalizeShareToken(rawToken);
  if (!token) return null;
  return (await db.prepare(PUBLIC_ORDER_SQL).bind(token).first()) ?? null;
}

/**
 * Aprovação do orçamento pelo cliente. A gravação confere de novo, na mesma
 * instrução, que o token continua válido e que a empresa não foi arquivada.
 */
export async function approvePublicQuoteCore(db, rawToken) {
  const token = normalizeShareToken(rawToken);
  if (!token) return { ok: false, reason: "not_found" };

  const result = await db
    .prepare(
      `UPDATE orders
          SET status = 'aprovado',
              client_approved_at = datetime('now'),
              updated_at = datetime('now')
        WHERE share_token = ?
          AND status = 'orcamento'
          AND EXISTS (
            SELECT 1 FROM companies co
             WHERE co.id = orders.company_id AND co.archived_at IS NULL
          )`,
    )
    .bind(token)
    .run();

  if (changesOf(result) === 1) {
    const order = await db.prepare("SELECT id FROM orders WHERE share_token = ?").bind(token).first();
    return { ok: true, orderId: order ? Number(order.id) : null };
  }

  const visible = await findPublicOrder(db, token);
  if (!visible) return { ok: false, reason: "not_found" };
  return { ok: false, reason: "not_quote", orderId: Number(visible.id) };
}
