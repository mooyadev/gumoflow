"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import {
  ONBOARDING_EVENT,
  SPOTLIGHT_DESKTOP_MIN,
  TOUR_STEPS,
  WELCOME_DONE,
  isRectOnScreen,
  placeSpotlightCard,
  restoreOnboarding,
  shouldAutoOpenWelcome,
  writeOnboarding,
} from "@/lib/onboarding";

const DASHBOARD_PATH = "/pedidos";
const RING_PAD = 6;

function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

// Elementos focáveis dentro do card (trap simples de Tab).
function focusables(root) {
  if (!root) return [];
  return Array.from(
    root.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'),
  );
}

function trapTab(event, root) {
  if (event.key !== "Tab") return;
  const items = focusables(root);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// Símbolo oficial 04A (4 paths exatos) com a peça em L no azul do Gumô Flow.
function FlowSymbol({ size = 30 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <path d="M 0 45.50 A 45.50 45.50 0 0 1 45.50 0 L 45.50 18.50 A 27.00 27.00 0 0 0 18.50 45.50 Z" fill="currentColor" />
      <path d="M 100 0 A 45.50 45.50 0 0 1 54.50 45.50 L 54.50 27.00 A 27.00 27.00 0 0 0 81.50 0 Z" fill="currentColor" />
      <path d="M 0 54.50 A 45.50 45.50 0 0 1 45.50 100 L 27.00 100 A 27.00 27.00 0 0 0 0 73.00 Z" fill="currentColor" />
      <path d="M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z" fill="#2563EB" />
    </svg>
  );
}

function WelcomeDialog({ onTour, onSkip, onDismiss }) {
  const titleId = useId();
  const descId = useId();
  const cardRef = useRef(null);
  const primaryRef = useRef(null);

  useEffect(() => {
    const previous = document.activeElement;
    primaryRef.current?.focus();
    function onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onDismiss();
      } else {
        trapTab(event, cardRef.current);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (previous instanceof HTMLElement) previous.focus?.();
    };
  }, [onDismiss]);

  return (
    <div className="gf-onb-layer" onPointerDown={(event) => event.target === event.currentTarget && onDismiss()}>
      <div
        ref={cardRef}
        className="gf-onb-welcome"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <button type="button" className="gf-onb-x" aria-label="Fechar boas-vindas" onClick={onDismiss}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <span className="gf-onb-mark">
          <FlowSymbol size={30} />
        </span>
        <h2 id={titleId}>Bem-vindo ao Gumô Flow</h2>
        <p id={descId}>
          Orçamentos, pedidos, catálogo e clientes num só lugar. Em 4 passos sua empresa
          já está vendendo pelo WhatsApp.
        </p>
        <div className="gf-onb-actions">
          <button ref={primaryRef} type="button" className="gf-onb-btn is-primary" onClick={onTour}>
            Fazer tour rápido (30s)
          </button>
          <button type="button" className="gf-onb-btn is-ghost" onClick={onSkip}>
            Ir direto ao painel
          </button>
        </div>
      </div>
    </div>
  );
}

// Primeiro [data-tour] realmente visível (sidebar desktop, barra inferior no
// celular, topbar ou cabeçalho do painel). Nunca um item da sidebar fechada.
function findTarget(key, { allowScroll }) {
  const nodes = Array.from(document.querySelectorAll(`[data-tour="${key}"]`));
  const viewport = viewportSize();
  for (const node of nodes) {
    let rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.left < 0 || rect.right > viewport.width) continue; // drawer fechado
    if (getComputedStyle(node).visibility === "hidden") continue;
    if (!isRectOnScreen(rect, viewport) && allowScroll) {
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
      rect = node.getBoundingClientRect();
    }
    if (isRectOnScreen(rect, viewport)) return node;
  }
  return null;
}

// Topo da barra inferior visível (mobile/tablet) para o bottom-sheet não cobri-la.
function bottomBarInset() {
  const bar = document.querySelector(".tabbar");
  if (!bar) return 0;
  const rect = bar.getBoundingClientRect();
  if (rect.height <= 0 || getComputedStyle(bar).display === "none") return 0;
  return Math.max(0, window.innerHeight - rect.top);
}

function Spotlight({ onFinish }) {
  const [index, setIndex] = useState(0);
  const [layout, setLayout] = useState(null);
  const cardRef = useRef(null);
  const nextRef = useRef(null);
  const titleId = useId();
  const bodyId = useId();
  const step = TOUR_STEPS[index];
  const isLast = index === TOUR_STEPS.length - 1;

  const measure = useCallback(
    (allowScroll = false) => {
      const viewport = viewportSize();
      const desktop = viewport.width >= SPOTLIGHT_DESKTOP_MIN;
      const target = findTarget(step.target, { allowScroll: allowScroll && desktop });
      const rect = target?.getBoundingClientRect() ?? null;
      const ring = rect
        ? {
            top: rect.top - RING_PAD,
            left: rect.left - RING_PAD,
            width: rect.width + RING_PAD * 2,
            height: rect.height + RING_PAD * 2,
          }
        : null;

      if (!desktop) {
        setLayout({ mode: "sheet", ring, inset: bottomBarInset() });
        return;
      }
      const card = cardRef.current;
      const size = { width: card?.offsetWidth || 340, height: card?.offsetHeight || 220 };
      if (!ring) {
        setLayout({ mode: "center", ring: null });
        return;
      }
      setLayout({ mode: "popover", ring, pos: placeSpotlightCard(ring, size, viewport) });
    },
    [step.target],
  );

  // Mede no passo novo (com scrollIntoView se preciso) e de novo após o card renderizar.
  useLayoutEffect(() => {
    measure(true);
    const raf = requestAnimationFrame(() => measure(false));
    return () => cancelAnimationFrame(raf);
  }, [measure]);

  useEffect(() => {
    let raf = 0;
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => measure(false));
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [measure]);

  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [index]);

  const next = useCallback(() => {
    if (isLast) onFinish();
    else setIndex((value) => Math.min(value + 1, TOUR_STEPS.length - 1));
  }, [isLast, onFinish]);
  const back = useCallback(() => setIndex((value) => Math.max(value - 1, 0)), []);

  useEffect(() => {
    const previous = document.activeElement;
    function onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onFinish();
      } else if (event.key === "ArrowRight") {
        next();
      } else if (event.key === "ArrowLeft") {
        back();
      } else {
        trapTab(event, cardRef.current);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (previous instanceof HTMLElement) previous.focus?.({ preventScroll: true });
    };
  }, [back, next, onFinish]);

  const mode = layout?.mode ?? "center";
  const cardStyle =
    mode === "popover"
      ? { top: layout.pos.top, left: layout.pos.left, width: layout.pos.width }
      : mode === "sheet"
        ? { bottom: `${(layout?.inset ?? 0) + 12}px` }
        : undefined;

  return (
    <div className={`gf-onb-spot is-${mode}${layout?.ring ? " has-target" : ""}`}>
      {layout?.ring ? (
        <div
          className="gf-onb-ring"
          aria-hidden="true"
          style={{
            top: layout.ring.top,
            left: layout.ring.left,
            width: layout.ring.width,
            height: layout.ring.height,
          }}
        />
      ) : (
        <div className="gf-onb-dim" aria-hidden="true" />
      )}

      <div
        ref={cardRef}
        className={`gf-onb-card is-${mode}`}
        data-placement={layout?.pos?.placement}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        style={cardStyle}
      >
        <div className="gf-onb-card-head">
          <span className="gf-onb-step" aria-live="polite">
            Passo {index + 1} de {TOUR_STEPS.length}
          </span>
          <button type="button" className="gf-onb-skip" onClick={onFinish}>
            Pular
          </button>
        </div>
        <div className="gf-onb-dots" aria-hidden="true">
          {TOUR_STEPS.map((item, i) => (
            <span key={item.target} className={i <= index ? "is-on" : ""} />
          ))}
        </div>
        <h3 id={titleId}>{step.title}</h3>
        <p id={bodyId}>{step.body}</p>
        <div className="gf-onb-card-actions">
          <button type="button" className="gf-onb-btn is-ghost" onClick={back} disabled={index === 0}>
            Voltar
          </button>
          <button ref={nextRef} type="button" className="gf-onb-btn is-primary" onClick={next}>
            {isLast ? "Concluir" : "Próximo"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Controlador global do onboarding (montado no layout do app).
export function FlowOnboarding({ userId, companyId, steps }) {
  const pathname = usePathname();
  const router = useRouter();
  const [phase, setPhase] = useState(null); // null | "welcome" | "tour"
  const [portal, setPortal] = useState(null);
  const checkedRef = useRef(false);

  useEffect(() => {
    setPortal(document.getElementById("gf-app-root"));
  }, []);

  // Abertura automática: só no painel inicial, 1º acesso e com passos pendentes.
  useEffect(() => {
    if (checkedRef.current || pathname !== DASHBOARD_PATH) return;
    checkedRef.current = true;
    if (shouldAutoOpenWelcome({ storage: safeStorage(), userId, companyId, steps })) {
      setPhase("welcome");
    }
  }, [pathname, userId, companyId, steps]);

  // "Rever guia inicial" (popover do perfil) reabre o boas-vindas e o checklist.
  useEffect(() => {
    function onEvent(event) {
      if (event?.detail?.action !== "reopen") return;
      restoreOnboarding(safeStorage(), userId, companyId);
      window.dispatchEvent(new CustomEvent(ONBOARDING_EVENT, { detail: { action: "sync" } }));
      setPhase("welcome");
    }
    window.addEventListener(ONBOARDING_EVENT, onEvent);
    return () => window.removeEventListener(ONBOARDING_EVENT, onEvent);
  }, [userId, companyId]);

  const markSeen = useCallback(() => {
    writeOnboarding(safeStorage(), "welcome", userId, companyId, WELCOME_DONE);
  }, [userId, companyId]);

  const dismiss = useCallback(() => {
    markSeen();
    setPhase(null);
  }, [markSeen]);

  const goDashboard = useCallback(() => {
    markSeen();
    setPhase(null);
    if (pathname !== DASHBOARD_PATH) router.push(DASHBOARD_PATH);
  }, [markSeen, pathname, router]);

  const startTour = useCallback(() => {
    markSeen();
    // Fecha o menu lateral do celular, se aberto, para não apontar para itens ocultos.
    const root = document.getElementById("gf-app-root");
    if (root?.hasAttribute("data-drawer")) {
      root.removeAttribute("data-drawer");
      document.body.style.overflow = "";
      window.dispatchEvent(new CustomEvent("gf-drawer-change", { detail: { open: false } }));
    }
    setPhase("tour");
  }, [markSeen]);

  const finishTour = useCallback(() => setPhase(null), []);

  if (!portal || !phase) return null;

  return createPortal(
    phase === "welcome" ? (
      <WelcomeDialog onTour={startTour} onSkip={goDashboard} onDismiss={dismiss} />
    ) : (
      <Spotlight onFinish={finishTour} />
    ),
    portal,
  );
}

export function reopenOnboarding() {
  window.dispatchEvent(new CustomEvent(ONBOARDING_EVENT, { detail: { action: "reopen" } }));
}
