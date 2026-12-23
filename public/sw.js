// Service worker mínimo do Gumô Flow: instalação do PWA e tela "Sem conexão".
// Regra obrigatória: não usa Cache Storage. Nenhuma resposta do servidor é guardada,
// então dados de uma empresa nunca sobram no aparelho para outro login.
// Rotas abaixo (API/OAuth, autenticação e páginas do cliente final) nem são interceptadas.
const BYPASS_ROOTS = [
  "/login",
  "/esqueci-senha",
  "/redefinir-senha",
  "/recuperar",
  "/convite",
  "/loja",
  "/p",
  "/c",
];

function isBypassedPath(pathname) {
  return (
    pathname.startsWith("/api/") ||
    BYPASS_ROOTS.some((root) => pathname === root || pathname.startsWith(root + "/"))
  );
}

// A página vive aqui dentro, e não em um arquivo .html em cache: a Cloudflare
// redireciona /offline.html para /offline, e o navegador recusa resposta
// redirecionada como resultado de uma navegação.
const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#F7F8FC" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#09090F" media="(prefers-color-scheme: dark)">
<title>Sem conexão — Gumô Flow</title>
<style>
:root { color-scheme: light dark; --bg: #F7F8FC; --ink: #09090F; --muted: #4B5563; }
@media (prefers-color-scheme: dark) { :root { --bg: #09090F; --ink: #F7F8FC; --muted: #B4B8C5; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--ink); font-family: "Plus Jakarta Sans", system-ui, sans-serif; text-align: center; }
main { max-width: 320px; }
svg { width: 56px; height: 56px; }
h1 { margin: 24px 0 8px; font-size: 24px; }
p { margin: 0 0 24px; color: var(--muted); line-height: 1.5; }
a { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 0 24px; border-radius: 12px; background: #2563EB; color: #FFFFFF; font-weight: 700; text-decoration: none; }
a:focus-visible { outline: 3px solid #93C5FD; outline-offset: 2px; }
</style>
</head>
<body>
<main>
<svg viewBox="0 0 100 100" aria-hidden="true">
<path fill="currentColor" d="M 0 45.50 A 45.50 45.50 0 0 1 45.50 0 L 45.50 18.50 A 27.00 27.00 0 0 0 18.50 45.50 Z"/>
<path fill="currentColor" d="M 100 0 A 45.50 45.50 0 0 1 54.50 45.50 L 54.50 27.00 A 27.00 27.00 0 0 0 81.50 0 Z"/>
<path fill="currentColor" d="M 0 54.50 A 45.50 45.50 0 0 1 45.50 100 L 27.00 100 A 27.00 27.00 0 0 0 0 73.00 Z"/>
<path fill="#2563EB" d="M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z"/>
</svg>
<h1>Sem conexão</h1>
<p>O Gumô Flow precisa de internet para abrir seus pedidos e estoque. Verifique o Wi-Fi ou os dados móveis.</p>
<a href="">Tentar novamente</a>
</main>
<script>addEventListener("online", function () { location.reload(); });</script>
</body>
</html>`;

function offlineResponse() {
  // Status 200: a TWA da Play Store encerra o app se a tela offline responder erro.
  return new Response(OFFLINE_HTML, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Só abertura de página. Imagens, RSC, formulários e downloads seguem direto à rede.
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassedPath(url.pathname)) return;
  event.respondWith(fetch(request).catch(offlineResponse));
});
