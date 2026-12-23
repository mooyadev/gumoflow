import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import manifest from "../app/manifest.js";
import {
  CLIENT_PAGE_METADATA,
  INSTALL_DISMISS_KEY,
  isClientPage,
  isIosDevice,
  isStandalone,
  readInstallDismissed,
  resolveInstallMode,
  saveInstallDismissed,
} from "../lib/pwa-install.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ORIGIN = "https://flow.gumovibetech.com.br";

function loadServiceWorker({ fetchImpl }) {
  const handlers = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, handler) => (handlers[type] = handler),
    skipWaiting() {},
    clients: { claim() {} },
  };
  // Sem `caches` no contexto: qualquer uso de Cache Storage quebraria o teste.
  vm.runInNewContext(read("public/sw.js"), { self, URL, Response, fetch: fetchImpl });
  return (path, { mode = "navigate", method = "GET", origin = ORIGIN } = {}) => {
    let response = null;
    handlers.fetch({
      request: { url: origin + path, mode, method },
      respondWith: (value) => (response = value),
    });
    return response;
  };
}

test("manifest tem os campos de instalação e mantém a identidade do app já instalado", () => {
  const data = manifest();
  assert.equal(data.id, "/pedidos");
  assert.equal(data.start_url, "/");
  assert.equal(data.scope, "/");
  assert.equal(data.display, "standalone");
  assert.equal(data.orientation, "portrait");
  assert.equal(data.lang, "pt-BR");
  assert.equal(data.theme_color, "#2563EB");
  assert.equal(data.background_color, "#F7F8FC");
  assert.ok(data.name && data.short_name && data.description);
});

test("ícones declarados existem no tamanho certo; maskable e Apple são opacos", () => {
  const icons = manifest().icons;
  for (const purpose of ["any", "maskable"]) {
    for (const sizes of ["192x192", "512x512"]) {
      assert.ok(icons.some((icon) => icon.purpose === purpose && icon.sizes === sizes));
    }
  }
  const files = [
    ...icons.map((icon) => [icon.src, icon.sizes, icon.purpose === "maskable"]),
    ["/brand/apple-touch-180.png", "180x180", true],
  ];
  for (const [src, sizes, opaque] of files) {
    const png = readFileSync(new URL(`../public${src.split("?")[0]}`, import.meta.url));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
    if (opaque) assert.equal(png[25], 2, `${src} deve ser RGB sem transparência`);
  }
});

test("service worker não intercepta API, autenticação, páginas do cliente nem o que não é navegação", () => {
  const dispatch = loadServiceWorker({ fetchImpl: async () => new Response("ok") });
  for (const path of [
    "/api/health",
    "/api/auth/google/callback?code=x",
    "/login",
    "/recuperar",
    "/redefinir-senha?token=x",
    "/convite/abc",
    "/loja/minha-loja",
    "/p/token",
    "/c/token",
  ]) {
    assert.equal(dispatch(path), null, path);
  }
  assert.equal(dispatch("/pedidos", { method: "POST" }), null);
  assert.equal(dispatch("/pedidos?_rsc=1", { mode: "cors" }), null);
  assert.equal(dispatch("/x", { origin: "https://accounts.google.com" }), null);
  // Prefixo parecido não pode cair na regra de /p.
  assert.notEqual(dispatch("/pedidos"), null);
});

test("service worker devolve a rede quando há conexão e 'Sem conexão' quando não há, sem guardar nada", async () => {
  const online = loadServiceWorker({ fetchImpl: async () => new Response("painel") });
  assert.equal(await (await online("/pedidos")).text(), "painel");

  const offline = loadServiceWorker({
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  const response = await offline("/");
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(html.includes("<h1>Sem conexão</h1>"));
  assert.ok(html.includes('lang="pt-BR"'));
  assert.equal(/\bcaches\s*\.|\.put\(|\.addAll\(/.test(read("public/sw.js")), false);
});

test("vitrine e pedido público não anunciam o app do lojista", () => {
  assert.equal(isClientPage("/loja/abc"), true);
  assert.equal(isClientPage("/p/token"), true);
  assert.equal(isClientPage("/c/token"), true);
  assert.equal(isClientPage("/pedidos"), false);
  assert.equal(isClientPage("/catalogo"), false);
  assert.equal(isClientPage("/"), false);
  assert.equal(CLIENT_PAGE_METADATA.manifest, null);
  for (const page of ["app/loja/[slug]/page.js", "app/p/[token]/page.js"]) {
    assert.ok(read(page).includes("...CLIENT_PAGE_METADATA"), page);
  }
});

test("convite: some no app instalado, usa o diálogo no Android e a dica no iPhone/iPad", () => {
  assert.equal(resolveInstallMode({ standalone: true, hasPrompt: true, ios: true }), "none");
  assert.equal(resolveInstallMode({ standalone: false, hasPrompt: true, ios: false }), "prompt");
  assert.equal(resolveInstallMode({ standalone: false, hasPrompt: false, ios: true }), "ios");
  assert.equal(resolveInstallMode({ standalone: false, hasPrompt: false, ios: false }), "none");

  assert.equal(isIosDevice({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)" }), true);
  assert.equal(isIosDevice({ userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 5 }), true);
  assert.equal(isIosDevice({ userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 0 }), false);
  assert.equal(isIosDevice({ userAgent: "Linux; Android 15" }), false);

  assert.equal(isStandalone({ navigator: { standalone: true } }), true);
  assert.equal(isStandalone({ navigator: {}, matchMedia: () => ({ matches: true }) }), true);
  assert.equal(isStandalone({ navigator: {}, matchMedia: () => ({ matches: false }) }), false);
});

test("dispensa do convite fica no localStorage e tolera armazenamento bloqueado", () => {
  const store = new Map();
  const win = {
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  };
  assert.equal(readInstallDismissed(win), false);
  saveInstallDismissed(win);
  assert.equal(store.get(INSTALL_DISMISS_KEY), "1");
  assert.equal(readInstallDismissed(win), true);

  const blocked = {
    get localStorage() {
      throw new Error("SecurityError");
    },
  };
  assert.equal(readInstallDismissed(blocked), false);
  assert.doesNotThrow(() => saveInstallDismissed(blocked));
});
