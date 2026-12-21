// Regras comerciais do documento (orçamento/pedido): validade, totais com frete e
// serviços, observações e a mensagem profissional do WhatsApp. Funções puras, usadas
// pelo servidor (lib/order-workflow.js, PDF) e pela tela.

import { brl, orderNumber } from "./format.js";
import { normalizeBrazilPhone } from "./whatsapp.js";

export const DEFAULT_VALIDITY_DAYS = 7;
export const MAX_VALIDITY_DAYS = 365;
export const MAX_EXTRA_CENTS = 100_000_000_00;
export const MAX_NOTES_LENGTH = 1000;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Data de hoje (AAAA-MM-DD) no fuso de Brasília. */
export function todayInSaoPaulo(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parts; // en-CA já formata como AAAA-MM-DD
}

function parseIsoDate(value) {
  const match = ISO_DATE.exec(String(value ?? "").trim());
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date;
}

export function isIsoDate(value) {
  return parseIsoDate(value) !== null;
}

/** Soma dias a uma data AAAA-MM-DD (ou ao dia de um "AAAA-MM-DD HH:MM:SS"). */
export function addDaysIso(value, days) {
  const date = parseIsoDate(String(value ?? "").slice(0, 10));
  if (!date) return null;
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

export function defaultValidUntil(today = todayInSaoPaulo()) {
  return addDaysIso(today, DEFAULT_VALIDITY_DAYS);
}

/** Validade efetiva: a gravada ou, em orçamentos antigos, 7 dias após a criação. */
export function quoteValidUntil(order) {
  if (isIsoDate(order?.valid_until)) return order.valid_until;
  return addDaysIso(String(order?.created_at ?? "").slice(0, 10), DEFAULT_VALIDITY_DAYS);
}

/** Orçamento aberto com validade vencida (depois do último dia válido). */
export function isQuoteExpired(order, today = todayInSaoPaulo()) {
  if (order?.status !== "orcamento") return false;
  const until = quoteValidUntil(order);
  return Boolean(until) && until < today;
}

/** "AAAA-MM-DD" → "DD/MM/AAAA" sem depender de fuso. */
export function formatIsoDateBr(value) {
  const match = ISO_DATE.exec(String(value ?? "").slice(0, 10));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

/** Centavos ≥ 0 a partir de número inteiro (vindo da tela já em centavos). */
export function normalizeExtraCents(value) {
  if (value === null || value === undefined || value === "") return 0;
  const cents = Number(value);
  if (!Number.isInteger(cents) || cents < 0 || cents > MAX_EXTRA_CENTS) return null;
  return cents;
}

/**
 * Valida frete, serviços, validade e observações enviados pela tela.
 * → { ok: true, extras } | { ok: false, error }
 */
export function normalizeOrderExtras(input = {}, { today = todayInSaoPaulo(), minDate = null } = {}) {
  const freteCents = normalizeExtraCents(input?.freteCents);
  if (freteCents === null) return { ok: false, error: "Frete inválido." };
  const servicosCents = normalizeExtraCents(input?.servicosCents);
  if (servicosCents === null) return { ok: false, error: "Valor de serviços inválido." };

  let validUntil = String(input?.validUntil ?? "").trim();
  if (!validUntil) validUntil = defaultValidUntil(today);
  if (!isIsoDate(validUntil)) return { ok: false, error: "Data de validade inválida." };
  const floor = minDate && minDate < today ? minDate : today;
  if (validUntil < floor) return { ok: false, error: "A validade não pode ser anterior a hoje." };
  if (validUntil > addDaysIso(today, MAX_VALIDITY_DAYS)) {
    return { ok: false, error: `A validade pode ser de até ${MAX_VALIDITY_DAYS} dias.` };
  }

  const notes = String(input?.observacoes ?? "").trim();
  if (notes.length > MAX_NOTES_LENGTH) {
    return { ok: false, error: `Observações com até ${MAX_NOTES_LENGTH} caracteres.` };
  }

  return {
    ok: true,
    extras: { freteCents, servicosCents, validUntil, observacoes: notes || null },
  };
}

/**
 * Totais do documento. Subtotal = soma pelo preço de catálogo (ou o praticado, em
 * itens antigos); descontos = diferença para o preço aplicado; total = itens + frete
 * + serviços.
 */
export function computeDocumentTotals(items = [], { freteCents = 0, servicosCents = 0 } = {}) {
  let grossCents = 0;
  let netCents = 0;
  for (const item of items) {
    const quantity = Number(item.quantity) || 0;
    const unit = Number(item.unit_price_cents) || 0;
    const list = Number(item.list_price_cents);
    const listUnit = Number.isFinite(list) && list > unit ? list : unit;
    grossCents += listUnit * quantity;
    netCents += unit * quantity;
  }
  const frete = Number(freteCents) || 0;
  const servicos = Number(servicosCents) || 0;
  return {
    grossCents,
    discountCents: grossCents - netCents,
    itemsNetCents: netCents,
    freteCents: frete,
    servicosCents: servicos,
    totalCents: netCents + frete + servicos,
  };
}

/**
 * Mensagem profissional para o WhatsApp: resumo, total e validade (orçamento).
 * `itemCount` é o número de linhas; `shareUrl` (opcional) é o link público ativo.
 */
export function buildCommercialMessage({
  clientName,
  companyName,
  status,
  number,
  itemCount,
  totalCents,
  validUntil,
  shareUrl = "",
}) {
  const isQuote = status === "orcamento";
  const doc = isQuote ? "orçamento" : "pedido";
  const name = String(clientName || "").trim();
  const company = String(companyName || "").trim();
  const lines = [
    name ? `Olá, ${name}! Tudo bem?` : "Olá! Tudo bem?",
    `Segue o ${doc} nº ${orderNumber(number)}${company ? ` da ${company}` : ""}:`,
    `• ${itemCount} ${itemCount === 1 ? "item" : "itens"}`,
    `• Total: ${brl(totalCents).replace(/\u00a0/g, " ")}`,
  ];
  if (isQuote && validUntil) lines.push(`• Válido até ${formatIsoDateBr(validUntil)}`);
  if (shareUrl) lines.push("", `Ver, baixar o PDF e aprovar: ${shareUrl}`);
  lines.push("", isQuote ? "Fico à disposição para qualquer ajuste." : "Qualquer dúvida, estou à disposição.");
  return lines.join("\n");
}

export function buildWhatsAppLink(phone, text) {
  const digits = normalizeBrazilPhone(phone);
  return `${digits ? `https://wa.me/${digits}` : "https://wa.me/"}?text=${encodeURIComponent(text)}`;
}
