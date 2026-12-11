// Service worker mínimo: o navegador exige um para instalar o app.
// Não guarda páginas em cache: o app sempre busca os dados atuais.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
});
