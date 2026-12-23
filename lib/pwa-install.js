// Regras puras da instalação do PWA (sem React), testadas em tests/pwa.test.mjs.

export const INSTALL_DISMISS_KEY = "gf_install_dismissed";

// Páginas abertas pelo cliente final da loja: vitrine, pedido e link do catálogo.
// Quem compra não deve ser convidado a instalar o painel do lojista.
const CLIENT_PAGE_ROOTS = ["/loja", "/p", "/c"];

export function isClientPage(pathname) {
  const path = String(pathname || "");
  return CLIENT_PAGE_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}

// Metadata que desfaz, nas páginas do cliente, o que o layout raiz declara para o app.
export const CLIENT_PAGE_METADATA = Object.freeze({
  manifest: null,
  appleWebApp: null,
  other: { "apple-mobile-web-app-capable": "no" },
});

export function isIosDevice(nav) {
  if (!nav) return false;
  if (/iphone|ipad|ipod/i.test(nav.userAgent || "")) return true;
  // O iPad se identifica como Mac; a tela de toque desfaz a dúvida.
  return nav.platform === "MacIntel" && Number(nav.maxTouchPoints) > 1;
}

export function isStandalone(win) {
  if (!win) return false;
  if (win.navigator?.standalone === true) return true; // iOS
  return Boolean(win.matchMedia?.("(display-mode: standalone)").matches);
}

/** "prompt" = o navegador oferece instalar; "ios" = só pelo Compartilhar; "none" = nada a mostrar. */
export function resolveInstallMode({ standalone, hasPrompt, ios }) {
  if (standalone) return "none";
  if (hasPrompt) return "prompt";
  return ios ? "ios" : "none";
}

// localStorage pode lançar erro (modo privado, cookies bloqueados).
export function readInstallDismissed(win) {
  try {
    return win.localStorage.getItem(INSTALL_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveInstallDismissed(win) {
  try {
    win.localStorage.setItem(INSTALL_DISMISS_KEY, "1");
  } catch {
    // Sem armazenamento, a dispensa vale só até recarregar.
  }
}
