import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CHECKLIST_ACTIVE,
  CHECKLIST_CLOSED,
  CHECKLIST_HIDDEN,
  TOUR_STEPS,
  WELCOME_DONE,
  checklistVisibility,
  computeOnboardingSteps,
  hasCustomCompanyName,
  isRectOnScreen,
  onboardingKey,
  onboardingProgress,
  placeSpotlightCard,
  readOnboarding,
  restoreOnboarding,
  shouldAutoOpenWelcome,
  writeOnboarding,
} from "../lib/onboarding.js";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

const EMPTY = { companyName: "Minha empresa", products: 0, clients: 0, orders: 0 };
const FULL = { companyName: "Loja Aurora", products: 3, clients: 2, orders: 1 };

test("passo 1: nome da empresa conta só quando não é vazio nem \"Minha empresa\"", () => {
  assert.equal(hasCustomCompanyName(""), false);
  assert.equal(hasCustomCompanyName("   "), false);
  assert.equal(hasCustomCompanyName(null), false);
  assert.equal(hasCustomCompanyName("Minha empresa"), false);
  assert.equal(hasCustomCompanyName("  MINHA EMPRESA "), false);
  assert.equal(hasCustomCompanyName("Loja Aurora"), true);
});

test("4 passos detectados pelos dados reais (empresa, produtos, clientes, pedidos)", () => {
  const empty = computeOnboardingSteps(EMPTY);
  assert.deepEqual(empty.map((s) => s.key), ["empresa", "produto", "cliente", "pedido"]);
  assert.deepEqual(empty.map((s) => s.done), [false, false, false, false]);
  assert.deepEqual(
    empty.map((s) => s.href),
    ["/conta?secao=empresa", "/catalogo", "/clientes", "/pedidos/novo"],
  );

  const partial = computeOnboardingSteps({ companyName: "Loja", products: 1, clients: "0", orders: null });
  assert.deepEqual(partial.map((s) => s.done), [true, true, false, false]);
  assert.deepEqual(onboardingProgress(partial), { done: 2, total: 4, pending: 2, complete: false, percent: 50 });

  const full = computeOnboardingSteps(FULL);
  assert.equal(onboardingProgress(full).complete, true);
  assert.equal(onboardingProgress(full).percent, 100);
  assert.deepEqual(computeOnboardingSteps().map((s) => s.done), [false, false, false, false]);
});

test("chave do localStorage isolada por usuário + empresa", () => {
  assert.equal(onboardingKey("welcome", 7, 12), "gf:onboarding:v1:7:12:welcome");
  assert.notEqual(onboardingKey("welcome", 7, 12), onboardingKey("welcome", 8, 12));
  assert.notEqual(onboardingKey("welcome", 7, 12), onboardingKey("welcome", 7, 13));

  const storage = memoryStorage();
  writeOnboarding(storage, "welcome", 7, 12, WELCOME_DONE);
  assert.equal(readOnboarding(storage, "welcome", 7, 12), WELCOME_DONE);
  assert.equal(readOnboarding(storage, "welcome", 7, 13), null);
  assert.equal(readOnboarding(storage, "welcome", 8, 12), null);
  writeOnboarding(storage, "welcome", 7, 12, null);
  assert.equal(readOnboarding(storage, "welcome", 7, 12), null);
});

test("storage indisponível (modo privado) não quebra o painel", () => {
  const broken = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
    removeItem() { throw new Error("blocked"); },
  };
  assert.equal(readOnboarding(broken, "welcome", 1, 1), null);
  assert.equal(writeOnboarding(broken, "welcome", 1, 1, "x"), false);
  assert.equal(readOnboarding(undefined, "welcome", 1, 1), null);
});

test("boas-vindas abre só no 1º acesso de conta com passos pendentes", () => {
  const storage = memoryStorage();
  const steps = computeOnboardingSteps(EMPTY);
  assert.equal(shouldAutoOpenWelcome({ storage, userId: 1, companyId: 5, steps }), true);

  writeOnboarding(storage, "welcome", 1, 5, WELCOME_DONE);
  assert.equal(shouldAutoOpenWelcome({ storage, userId: 1, companyId: 5, steps }), false);
  // Outra empresa do mesmo login ainda recebe o boas-vindas.
  assert.equal(shouldAutoOpenWelcome({ storage, userId: 1, companyId: 6, steps }), true);

  // Conta já populada nunca é interrompida.
  const full = computeOnboardingSteps(FULL);
  assert.equal(shouldAutoOpenWelcome({ storage: memoryStorage(), userId: 2, companyId: 9, steps: full }), false);
  assert.equal(shouldAutoOpenWelcome({ storage, userId: 1, companyId: null, steps }), false);
});

test("checklist: ocultar, concluir 4/4, fechar guia e restaurar", () => {
  const storage = memoryStorage();
  const ctx = { storage, userId: 3, companyId: 4 };
  const pending = computeOnboardingSteps(EMPTY);
  const full = computeOnboardingSteps(FULL);

  assert.equal(checklistVisibility({ ...ctx, steps: pending }), true);
  // Conta populada que nunca acompanhou o guia não vê o card.
  assert.equal(checklistVisibility({ ...ctx, steps: full }), false);

  writeOnboarding(storage, "checklist", 3, 4, CHECKLIST_HIDDEN);
  assert.equal(checklistVisibility({ ...ctx, steps: pending }), false);
  assert.equal(checklistVisibility({ storage, userId: 3, companyId: 99, steps: pending }), true);

  writeOnboarding(storage, "checklist", 3, 4, CHECKLIST_ACTIVE);
  assert.equal(checklistVisibility({ ...ctx, steps: full }), true, "banner de conclusão até Fechar guia");

  writeOnboarding(storage, "checklist", 3, 4, CHECKLIST_CLOSED);
  assert.equal(checklistVisibility({ ...ctx, steps: full }), false);

  writeOnboarding(storage, "welcome", 3, 4, WELCOME_DONE);
  restoreOnboarding(storage, 3, 4);
  assert.equal(readOnboarding(storage, "welcome", 3, 4), null);
  assert.equal(checklistVisibility({ ...ctx, steps: full }), true);
});

test("Spotlight: 4 passos reais e card sempre dentro da viewport", () => {
  assert.deepEqual(TOUR_STEPS.map((s) => s.target), ["catalogo", "clientes", "novo-pedido", "gumo-ia"]);
  const card = { width: 340, height: 220 };

  for (const viewport of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    const targets = [
      { left: 12, top: 180, width: 236, height: 40 }, // item da sidebar
      { left: 12, top: viewport.height - 60, width: 236, height: 40 }, // perto do rodapé
      { left: viewport.width - 120, top: 10, width: 108, height: 40 }, // Gumô IA na topbar
      { left: viewport.width - 40, top: viewport.height - 40, width: 60, height: 60 }, // vazando
    ];
    for (const target of targets) {
      const pos = placeSpotlightCard(target, card, viewport);
      assert.ok(pos.left >= 16, `left ${pos.left}`);
      assert.ok(pos.top >= 16, `top ${pos.top}`);
      assert.ok(pos.left + pos.width <= viewport.width - 16, `right ${pos.left + pos.width}`);
      assert.ok(pos.top + card.height <= viewport.height - 16, `bottom ${pos.top + card.height}`);
    }
  }

  assert.equal(placeSpotlightCard({ left: 12, top: 180, width: 236, height: 40 }, card, { width: 1366, height: 768 }).placement, "right");
  assert.equal(placeSpotlightCard({ left: 1250, top: 10, width: 108, height: 40 }, card, { width: 1366, height: 768 }).placement, "bottom");
  // Card maior que a tela é encolhido para caber.
  assert.equal(placeSpotlightCard({ left: 0, top: 0, width: 10, height: 10 }, { width: 900, height: 200 }, { width: 360, height: 800 }).width, 328);
});

test("alvo oculto (sidebar fechada fora da tela) não é destacado", () => {
  const vp = { width: 412, height: 915 };
  assert.equal(isRectOnScreen({ left: -300, right: -64, top: 100, bottom: 140, width: 236, height: 40 }, vp), false);
  assert.equal(isRectOnScreen({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }, vp), false);
  assert.equal(isRectOnScreen({ left: 300, right: 400, top: 10, bottom: 50, width: 100, height: 40 }, vp), true);
  assert.equal(isRectOnScreen({ left: 300, right: 400, top: 900, bottom: 940, width: 100, height: 40 }, vp), false);
});

test("integração: portal no #gf-app-root, item \"Rever guia inicial\" e guardrails", () => {
  const onboarding = read("app/(app)/flow-onboarding.js");
  const checklist = read("app/(app)/first-steps.js");
  const userMenu = read("app/(app)/user-menu.js");
  const layout = read("app/(app)/layout.js");
  const pedidos = read("app/(app)/pedidos/page.js");

  assert.match(onboarding, /createPortal\(/);
  assert.match(onboarding, /getElementById\("gf-app-root"\)/);
  assert.match(onboarding, /"Escape"/);
  assert.match(onboarding, /Bem-vindo ao Gumô Flow/);
  assert.match(onboarding, /Fazer tour rápido \(30s\)/);
  assert.match(onboarding, /Ir direto ao painel/);
  assert.match(onboarding, /scrollIntoView\(\{ block: "nearest"/);
  assert.match(onboarding, /getBoundingClientRect\(\)/);
  assert.match(onboarding, /Passo \{index \+ 1\} de \{TOUR_STEPS\.length\}/);
  assert.match(checklist, /Primeiros passos/);
  assert.match(checklist, /Fechar guia/);
  assert.match(userMenu, /Rever guia inicial/);
  assert.match(layout, /<FlowOnboarding/);
  assert.match(pedidos, /<FirstStepsChecklist/);

  for (const tour of ["catalogo", "clientes", "novo-pedido", "gumo-ia"]) {
    const all = [layout, read("app/(app)/sidebar-nav.js"), read("app/(app)/nav.js"), pedidos, read("components/gumo-ia-drawer.js")].join("\n");
    assert.match(all, new RegExp(`data-tour(=|: )"${tour}"|tour: "${tour}"`), tour);
  }

  for (const src of [onboarding, checklist, read("lib/onboarding.js")]) {
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/);
    assert.doesNotMatch(src, /\bPRAGMA\s/i);
  }
});
