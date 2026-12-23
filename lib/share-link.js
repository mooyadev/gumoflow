// Link público do pedido (/p/[token]): criar, trocar, revogar e consultar.
//
// O token é longo e aleatório. "Revogar" apaga o token (o endereço antigo passa a
// dar 404) e "Gerar novo link" troca por outro. Todo link criado ou trocado expira
// sozinho em SHARE_LINK_TTL_DAYS dias (`orders.share_expires_at`). A página
// pública, o PDF público e a aprovação do cliente só respondem com o link ativo
// (não revogado e não expirado) e a empresa do pedido não arquivada.

import { changesOf } from "./order-workflow.js";
import { DEFAULT_VALIDITY_DAYS, todayInSaoPaulo } from "./order-commercial.js";

export const SHARE_LINK_TTL_DAYS = 30;
const MAX_SHARE_LINK_TTL_DAYS = 365;

/** Condição SQL de link ativo (expiração gravada e ainda no futuro). */
export const SHARE_LINK_ACTIVE_SQL = "o.share_expires_at IS NOT NULL AND o.share_expires_at > datetime('now')";

function ttlModifier(ttlDays) {
  const days = Math.floor(Number(ttlDays));
  const safe = Number.isFinite(days) && days > 0 ? Math.min(days, MAX_SHARE_LINK_TTL_DAYS) : SHARE_LINK_TTL_DAYS;
  return `+${safe} days`;
}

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
 * Cria (ou troca) o token do pedido da empresa, válido por `ttlDays` dias
 * (padrão SHARE_LINK_TTL_DAYS). Com `onlyIfMissing`, mantém o link atual se ele
 * existir e ainda estiver válido; link expirado é trocado por um novo.
 */
export async function regenerateShareToken(
  db,
  { companyId, orderId: rawOrderId, onlyIfMissing = false, token = newShareToken(), ttlDays = SHARE_LINK_TTL_DAYS },
) {
  const orderId = parseId(rawOrderId);
  if (!orderId) return { ok: false, reason: "not_found" };

  const onlyWhenMissing = onlyIfMissing
    ? " AND (share_token IS NULL OR share_expires_at IS NULL OR share_expires_at <= datetime('now'))"
    : "";
  const result = await db
    .prepare(
      `UPDATE orders SET share_token = ?, share_expires_at = datetime('now', ?)
        WHERE id = ? AND company_id = ?${onlyWhenMissing}`,
    )
    .bind(token, ttlModifier(ttlDays), orderId, companyId)
    .run();

  const order = await db
    .prepare("SELECT share_token, share_expires_at FROM orders WHERE id = ? AND company_id = ?")
    .bind(orderId, companyId)
    .first();
  if (!order) return { ok: false, reason: "not_found" };
  return {
    ok: true,
    created: changesOf(result) === 1,
    token: order.share_token,
    expiresAt: order.share_expires_at,
  };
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
    .prepare("UPDATE orders SET share_token = NULL, share_expires_at = NULL WHERE id = ? AND company_id = ?")
    .bind(orderId, companyId)
    .run();
  return { ok: true };
}

const PUBLIC_ORDER_SQL = `SELECT o.id, o.number, o.status, o.total_cents, o.created_at, o.client_approved_at, o.client_approved_by,
        o.share_token, o.share_expires_at, o.company_id,
        o.valid_until, o.frete_cents, o.servicos_cents, o.observacoes, o.payment_terms,
        c.name AS client_name,
        co.name AS company_name, co.whatsapp AS company_whatsapp, co.mime AS company_mime, co.logo AS company_logo,
        co.theme_accent,
        co.pix_enabled, co.pix_key, co.pix_name, co.pix_city, co.pix_on_quote
   FROM orders o
   JOIN clients c ON c.id = o.client_id
   JOIN companies co ON co.id = o.company_id
  WHERE o.share_token = ? AND ${SHARE_LINK_ACTIVE_SQL} AND co.archived_at IS NULL`;

/**
 * Pedido visível pelo link público, ou null (token inválido, revogado, expirado
 * ou empresa arquivada).
 */
export async function findPublicOrder(db, rawToken) {
  const token = normalizeShareToken(rawToken);
  if (!token) return null;
  return (await db.prepare(PUBLIC_ORDER_SQL).bind(token).first()) ?? null;
}

/** Logo da loja para a prévia do link (WhatsApp), só com o link ativo. → { bytes, mime } | null */
export async function loadPublicOrderLogo(db, rawToken) {
  const order = await findPublicOrder(db, rawToken);
  if (!order?.company_logo) return null;
  // O D1 devolve o BLOB como lista de bytes ou ArrayBuffer.
  const raw = order.company_logo;
  const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
  return bytes.length > 0 ? { bytes, mime: order.company_mime || "image/png" } : null;
}

const MAX_APPROVER_NAME = 80;
const MAX_APPROVAL_NOTE = 500;

const cleanText = (value) => (typeof value === "string" ? value.trim() : "");

/**
 * Aceite formal do cliente. Só registra quem aprovou: o orçamento continua aberto, sem
 * mexer em estoque nem parcelas, até o vendedor usar "Converter em Pedido" (ADR-022).
 * A gravação confere na mesma instrução que o link vale, a empresa está ativa, o
 * orçamento está aberto, dentro da validade e ainda sem aceite.
 * → { ok: true, alreadyApproved, orderId, companyId, number }
 * | { ok: false, reason: "not_found" | "name" | "expired" | "not_quote" }
 */
export async function approvePublicQuoteCore(
  db,
  rawToken,
  { approvedBy, note, ipHash = null, today = todayInSaoPaulo() } = {},
) {
  const order = await findPublicOrder(db, rawToken);
  if (!order) return { ok: false, reason: "not_found" };

  const name = cleanText(approvedBy).replace(/\s+/g, " ").slice(0, MAX_APPROVER_NAME);
  if (!name) return { ok: false, reason: "name" };

  const saved = await db
    .prepare(
      `UPDATE orders
          SET client_approved_at = datetime('now'), client_approved_by = ?, client_approved_note = ?,
              client_approved_ip_hash = ?, updated_at = datetime('now')
        WHERE id = ? AND company_id = ? AND share_token = ?
          AND status = 'orcamento'
          AND client_approved_at IS NULL
          AND share_expires_at > datetime('now')
          AND COALESCE(valid_until, date(created_at, ?)) >= ?
          AND EXISTS (
            SELECT 1 FROM companies co
             WHERE co.id = orders.company_id AND co.archived_at IS NULL
          )`,
    )
    .bind(
      name,
      cleanText(note).slice(0, MAX_APPROVAL_NOTE) || null,
      ipHash,
      order.id,
      order.company_id,
      order.share_token,
      `+${DEFAULT_VALIDITY_DAYS} days`,
      today,
    )
    .run();

  const reference = { orderId: Number(order.id), companyId: Number(order.company_id), number: order.number };
  if (changesOf(saved) === 1) return { ok: true, alreadyApproved: false, ...reference };

  // Nada gravado: relê para explicar (outra aba pode ter aprovado no mesmo instante).
  const current = await findPublicOrder(db, rawToken);
  if (!current) return { ok: false, reason: "not_found" };
  if (current.client_approved_at && current.status !== "cancelado") {
    return { ok: true, alreadyApproved: true, ...reference };
  }
  return { ok: false, reason: current.status === "orcamento" ? "expired" : "not_quote" };
}
