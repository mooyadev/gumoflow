// Condições de pagamento, parcelas (recebíveis) e comissão do vendedor — v1.15.0.
//
// Funções puras, usadas pelo servidor (lib/receivables.js, PDF, relatórios) e pela tela.
// Dinheiro sempre em centavos inteiros (ADR-013): nada de ponto flutuante em valor.

import { brl } from "./format.js";
import { addDaysIso, todayInSaoPaulo } from "./order-commercial.js";

/**
 * Presets prontos (chips na tela). `days` = prazo de cada parcela, contado da data em
 * que o pedido é confirmado. "Fiado" é conta a receber sem entrada, com acerto em 30 dias.
 */
export const PAYMENT_TERMS = Object.freeze({
  A_VISTA_PIX: Object.freeze({ chip: "À vista Pix", label: "À vista (Pix)", days: Object.freeze([0]) }),
  "30_DIAS": Object.freeze({ chip: "30d", label: "30 dias", days: Object.freeze([30]) }),
  "30_60": Object.freeze({ chip: "30/60", label: "30/60 dias", days: Object.freeze([30, 60]) }),
  "30_60_90": Object.freeze({ chip: "30/60/90", label: "30/60/90 dias", days: Object.freeze([30, 60, 90]) }),
  FIADO: Object.freeze({ chip: "Fiado", label: "Fiado (acerto em 30 dias)", days: Object.freeze([30]) }),
});

export const PAYMENT_TERM_KEYS = Object.freeze(Object.keys(PAYMENT_TERMS));
export const DEFAULT_PAYMENT_TERMS = "A_VISTA_PIX";
export const INSTALLMENT_STATUSES = Object.freeze(["pendente", "pago", "atrasado"]);
export const MAX_SELLER_NAME = 80;

/** Chave válida, o padrão (à vista) quando vazio, ou null quando inválida. */
export function normalizePaymentTerms(value) {
  const key = String(value ?? "").trim();
  if (!key) return DEFAULT_PAYMENT_TERMS;
  return PAYMENT_TERM_KEYS.includes(key) ? key : null;
}

/** Nome da condição; pedidos antigos sem condição contam como à vista. */
export function paymentTermsLabel(value) {
  return PAYMENT_TERMS[value]?.label ?? PAYMENT_TERMS[DEFAULT_PAYMENT_TERMS].label;
}

/** QR Pix do total só faz sentido no à vista (ou sem condição, em pedidos antigos). */
export function allowsPixQr(terms) {
  const key = String(terms ?? "").trim();
  return !key || key === "A_VISTA_PIX";
}

/**
 * Divide o total em `count` parcelas inteiras com soma exata: as primeiras recebem o
 * valor arredondado para baixo e a última absorve os centavos que sobram.
 * Ex.: 10000 em 3 → [3333, 3333, 3334].
 */
export function splitInstallments(totalCents, count) {
  const total = Number(totalCents);
  const n = Number(count);
  if (!Number.isInteger(total) || total < 0) throw new Error("Total inválido para parcelar.");
  if (!Number.isInteger(n) || n < 1) throw new Error("Número de parcelas inválido.");
  const base = Math.floor(total / n);
  const values = Array.from({ length: n }, () => base);
  values[n - 1] = total - base * (n - 1);
  return values;
}

/**
 * Parcelas de um pedido confirmado: número, valor e vencimento (AAAA-MM-DD).
 * Total zero não gera recebível.
 */
export function buildInstallmentPlan({ totalCents, terms, baseDate = todayInSaoPaulo() }) {
  const total = Number(totalCents) || 0;
  if (total <= 0) return [];
  const preset = PAYMENT_TERMS[terms] ?? PAYMENT_TERMS[DEFAULT_PAYMENT_TERMS];
  const values = splitInstallments(total, preset.days.length);
  return preset.days.map((days, index) => ({
    numero: index + 1,
    valorCents: values[index],
    vencimento: addDaysIso(baseDate, days),
  }));
}

/** "30/60/90 dias · 3x (R$ 33,33 + R$ 33,33 + R$ 33,34)" para o PDF e a tela. */
export function paymentTermsSummary(terms, totalCents) {
  const label = paymentTermsLabel(terms);
  const total = Number(totalCents) || 0;
  const preset = PAYMENT_TERMS[terms] ?? PAYMENT_TERMS[DEFAULT_PAYMENT_TERMS];
  if (total <= 0 || preset.days.length === 1) return label;
  const values = splitInstallments(total, preset.days.length).map((cents) => brl(cents).replace(/\u00a0/g, " "));
  const equal = values.every((value) => value === values[0]);
  return equal
    ? `${label} · ${values.length}x de ${values[0]}`
    : `${label} · ${values.length}x (${values.join(" + ")})`;
}

/**
 * Valida vendedor e comissão vindos da tela.
 * → { ok: true, sales: { vendedorNome, comissaoPct } } | { ok: false, error }
 */
export function normalizeSalesInfo(input = {}) {
  const name = String(input?.vendedorNome ?? "").trim().replace(/\s+/g, " ");
  if (name.length > MAX_SELLER_NAME) {
    return { ok: false, error: `Nome do vendedor com até ${MAX_SELLER_NAME} caracteres.` };
  }
  const raw = input?.comissaoPct;
  let pct = 0;
  if (raw !== null && raw !== undefined && String(raw).trim() !== "") {
    pct = Number(String(raw).replace(",", "."));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return { ok: false, error: "Comissão deve ficar entre 0% e 100%." };
    }
    pct = Math.round(pct * 100) / 100;
  }
  return { ok: true, sales: { vendedorNome: name || null, comissaoPct: pct } };
}

/**
 * Comissão em centavos sobre os itens do pedido (sem frete e sem serviços),
 * arredondada para o centavo mais próximo.
 */
export function commissionCents({ totalCents, freteCents = 0, servicosCents = 0, comissaoPct = 0 }) {
  const base = Math.max(0, (Number(totalCents) || 0) - (Number(freteCents) || 0) - (Number(servicosCents) || 0));
  const pct = Number(comissaoPct) || 0;
  if (pct <= 0) return 0;
  return Math.round((base * pct) / 100);
}

/**
 * Situação da parcela para a tela de recebíveis: `pago`, `atrasado` (pendente com
 * vencimento antes de hoje), `hoje` (vence hoje) ou `pendente`.
 */
export function installmentBucket(parcela, today = todayInSaoPaulo()) {
  if (parcela?.status === "pago") return "pago";
  const due = String(parcela?.vencimento ?? "").slice(0, 10);
  if (due && due < today) return "atrasado";
  if (due === today) return "hoje";
  return "pendente";
}

/** Filtros da tela Financeiro / Recebíveis. */
export const RECEIVABLE_FILTERS = Object.freeze([
  { key: "pendentes", label: "Pendentes" },
  { key: "hoje", label: "Vencendo hoje" },
  { key: "atrasadas", label: "Atrasadas" },
  { key: "pagas", label: "Pagas" },
]);

export function normalizeReceivableFilter(value) {
  const key = String(value ?? "").trim();
  return RECEIVABLE_FILTERS.some((filter) => filter.key === key) ? key : "pendentes";
}
