// Onboarding híbrido do Gumô Flow (boas-vindas → Spotlight opcional + Checklist vivo).
// Lógica pura, sem React nem D1: usada pelos componentes do painel e pelos testes.
// A persistência fica só no localStorage do navegador, isolada por usuário + empresa
// (nada de migração de banco).

import { ACCOUNT_COMPANY_HREF } from "./account-sections.js";

export const ONBOARDING_VERSION = "v1";
export const ONBOARDING_EVENT = "gf-onboarding";
export const ONBOARDING_TOTAL = 4;

// Estados persistidos
export const WELCOME_DONE = "done";
export const CHECKLIST_ACTIVE = "active"; // exibido (ou restaurado via "Rever guia inicial")
export const CHECKLIST_HIDDEN = "hidden"; // botão "Ocultar"
export const CHECKLIST_CLOSED = "closed"; // botão "Fechar guia" ao concluir 4/4

const DEFAULT_COMPANY_NAMES = new Set(["", "minha empresa", "sem nome"]);

export function hasCustomCompanyName(name) {
  const clean = String(name ?? "").trim().toLowerCase();
  return !DEFAULT_COMPANY_NAMES.has(clean);
}

function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

// Os 4 passos de "Primeiros passos", concluídos pelos dados reais da empresa.
export function computeOnboardingSteps({ companyName, products, clients, orders } = {}) {
  return [
    {
      key: "empresa",
      title: "Definir nome da empresa",
      hint: "Aparece no painel, nos PDFs e no link do orçamento.",
      href: ACCOUNT_COMPANY_HREF,
      cta: "Definir nome",
      done: hasCustomCompanyName(companyName),
    },
    {
      key: "produto",
      title: "Cadastrar 1º produto",
      hint: "Preço e estoque ficam salvos no Catálogo.",
      href: "/catalogo",
      cta: "Abrir Catálogo",
      done: positive(products),
    },
    {
      key: "cliente",
      title: "Cadastrar 1º cliente",
      hint: "Contato e histórico de compras num só lugar.",
      href: "/clientes",
      cta: "Abrir Clientes",
      done: positive(clients),
    },
    {
      key: "pedido",
      title: "Criar 1º orçamento",
      hint: "Gere o link público e envie pelo WhatsApp.",
      href: "/pedidos/novo",
      cta: "Novo orçamento",
      done: positive(orders),
    },
  ];
}

export function onboardingProgress(steps = []) {
  const total = steps.length || ONBOARDING_TOTAL;
  const done = steps.filter((step) => step.done).length;
  return {
    done,
    total,
    pending: total - done,
    complete: done >= total,
    percent: Math.round((done / total) * 100),
  };
}

// Chave isolada por usuário + empresa: outro login ou outra empresa no mesmo
// navegador começa o próprio onboarding.
export function onboardingKey(kind, userId, companyId) {
  const user = String(userId ?? "").trim() || "anon";
  const company = String(companyId ?? "").trim() || "none";
  return `gf:onboarding:${ONBOARDING_VERSION}:${user}:${company}:${kind}`;
}

export function readOnboarding(storage, kind, userId, companyId) {
  try {
    return storage?.getItem(onboardingKey(kind, userId, companyId)) ?? null;
  } catch {
    return null;
  }
}

export function writeOnboarding(storage, kind, userId, companyId, value) {
  try {
    const key = onboardingKey(kind, userId, companyId);
    if (value === null || value === undefined) storage?.removeItem(key);
    else storage?.setItem(key, String(value));
    return true;
  } catch {
    return false;
  }
}

// Boas-vindas só abre sozinho no 1º acesso: sem flag salva e com passos pendentes.
// Contas já populadas (4/4) nunca são interrompidas.
export function shouldAutoOpenWelcome({ storage, userId, companyId, steps }) {
  if (!companyId) return false;
  if (onboardingProgress(steps).complete) return false;
  return readOnboarding(storage, "welcome", userId, companyId) !== WELCOME_DONE;
}

// Checklist aparece enquanto houver passos pendentes (salvo se ocultado) e, depois de
// 4/4, só para quem o acompanhou — exibindo o banner de conclusão até "Fechar guia".
export function checklistVisibility({ storage, userId, companyId, steps }) {
  const state = readOnboarding(storage, "checklist", userId, companyId);
  const { complete } = onboardingProgress(steps);
  if (state === CHECKLIST_HIDDEN || state === CHECKLIST_CLOSED) return false;
  if (!complete) return true;
  return state === CHECKLIST_ACTIVE;
}

// "Rever guia inicial": limpa ocultação/fechamento e reabre o boas-vindas.
export function restoreOnboarding(storage, userId, companyId) {
  writeOnboarding(storage, "welcome", userId, companyId, null);
  writeOnboarding(storage, "checklist", userId, companyId, CHECKLIST_ACTIVE);
}

// Passos reais do Spotlight. `target` casa com [data-tour="..."] na sidebar,
// barra inferior, topbar ou cabeçalho do painel (o 1º alvo visível vence).
export const TOUR_STEPS = [
  {
    target: "catalogo",
    title: "Catálogo",
    body: "Cadastre seus produtos uma vez só: preço, estoque e foto entram prontos em todo orçamento.",
  },
  {
    target: "clientes",
    title: "Clientes",
    body: "Contato e histórico de cada cliente ficam salvos para vender de novo sem redigitar nada.",
  },
  {
    target: "novo-pedido",
    title: "Novo pedido / orçamento",
    body: "Monte o orçamento em segundos e gere um link público para enviar pelo WhatsApp.",
  },
  {
    target: "gumo-ia",
    title: "Gumô IA",
    body: "Pergunte sobre pedidos, clientes e faturamento — a Gumô IA responde com os dados da sua empresa.",
  },
];

export const SPOTLIGHT_DESKTOP_MIN = 1024;

function clamp(value, min, max) {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

// Posiciona o card do Spotlight ao lado do alvo com "collision clamping":
// tenta direita → abaixo → acima → esquerda e, no fim, prende tudo dentro da
// viewport (margem mínima), para nunca cortar em 1366×768 ou 1920×1080.
export function placeSpotlightCard(target, card, viewport, { gap = 16, margin = 16 } = {}) {
  const vw = viewport.width;
  const vh = viewport.height;
  const cw = Math.min(card.width, vw - margin * 2);
  const ch = Math.min(card.height, vh - margin * 2);
  const centerY = target.top + target.height / 2 - ch / 2;
  const centerX = target.left + target.width / 2 - cw / 2;

  const candidates = [
    { placement: "right", left: target.left + target.width + gap, top: centerY,
      fits: target.left + target.width + gap + cw <= vw - margin },
    { placement: "bottom", left: centerX, top: target.top + target.height + gap,
      fits: target.top + target.height + gap + ch <= vh - margin },
    { placement: "top", left: centerX, top: target.top - gap - ch,
      fits: target.top - gap - ch >= margin },
    { placement: "left", left: target.left - gap - cw, top: centerY,
      fits: target.left - gap - cw >= margin },
  ];

  const chosen = candidates.find((c) => c.fits) ?? candidates[1];
  return {
    placement: chosen.placement,
    left: Math.round(clamp(chosen.left, margin, vw - margin - cw)),
    top: Math.round(clamp(chosen.top, margin, vh - margin - ch)),
    width: Math.round(cw),
  };
}

// Um alvo só é destacável se estiver realmente na tela (sidebar fechada no
// mobile fica fora da viewport por transform e é ignorada).
export function isRectOnScreen(rect, viewport, { bottomInset = 0, topInset = 0 } = {}) {
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  return (
    rect.left >= 0 &&
    rect.right <= viewport.width &&
    rect.top >= topInset &&
    rect.bottom <= viewport.height - bottomInset
  );
}
