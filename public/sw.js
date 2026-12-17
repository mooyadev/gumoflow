// Service worker mínimo do Gumô Flow: permite instalação PWA sem cachear rotas autenticadas ou APIs.
// Regra obrigatória: NUNCA interceptar nem cachear /api/*, /login, /esqueci-senha ou /redefinir-senha.
function isBypassedPath(pathname) {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/esqueci-senha" ||
    pathname.startsWith("/esqueci-senha/") ||
    pathname === "/redefinir-senha" ||
    pathname.startsWith("/redefinir-senha/")
  );
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassedPath(url.pathname)) return;
});
