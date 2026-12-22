// Hardening da vitrine pública e do upgrade de schema (v1.20.1, ADR-024).
// SQLite real (node:sqlite) no formato do D1.
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { claimCatalogIpAttempt, claimCatalogStoreSlot, CATALOG_MAX_PER_STORE } from "../lib/catalog-rate-limit.js";
import {
  createCatalogoDraft,
  loadPublicProducts,
  loadStoreLogo,
  loadStoreProductPhoto,
} from "../lib/catalogo-online.js";
import { handleCatalogOrder } from "../lib/catalogo-pedido.js";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import { aggregateCompanyActivity } from "../lib/internal-ai-usage.js";
import { addToCart, cartTotalCents, setCartQuantity } from "../lib/loja-carrinho.js";
import { hashVisitorIp } from "../lib/quote-radar.js";
import { buildStoreWhatsAppUrl, maskBrazilPhone } from "../lib/whatsapp.js";

function createD1(sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })) {
  function prepare(sql) {
    let params = [];
    const stmt = {
      bind(...values) {
        params = values.map((v) => (typeof v === "boolean" ? Number(v) : v));
        return stmt;
      },
      async first() {
        return sqlite.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
      },
      runSync() {
        return sqlite.prepare(sql).run(...params);
      },
    };
    return stmt;
  }
  return {
    sqlite,
    prepare,
    async exec(text) {
      for (const line of String(text).split("\n")) if (line.trim()) sqlite.exec(line);
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => ({ meta: { changes: Number(s.runSync().changes) } }));
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const run = (db, sql, ...params) => db.sqlite.prepare(sql).run(...params);
const one = (db, sql, ...params) => db.sqlite.prepare(sql).get(...params);
const count = (db, table) => Number(one(db, `SELECT COUNT(*) AS n FROM ${table}`).n);

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-22T15:00:00Z");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

let seq = 0;
function seedStore(db, { slug = "loja-sol", ativo = 1, exibirPreco = 1, ocultar = 0, whatsapp = null, logo = null } = {}) {
  seq += 1;
  const userId = Number(
    run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", `dono${seq}@loja.com.br`).lastInsertRowid,
  );
  return Number(
    run(
      db,
      `INSERT INTO companies (user_id, name, whatsapp, logo, mime, catalogo_ativo, catalogo_slug, catalogo_exibir_preco, catalogo_ocultar_sem_estoque)
       VALUES (?, 'Loja Sol', ?, ?, ?, ?, ?, ?, ?)`,
      userId, whatsapp, logo, logo ? "image/png" : null, ativo, slug, exibirPreco, ocultar,
    ).lastInsertRowid,
  );
}

function addProduct(db, companyId, { price = 98765, active = 1, stock = 10, tier = null, photo = false } = {}) {
  seq += 1;
  const id = Number(
    run(
      db,
      "INSERT INTO products (company_id, name, code, unit, price_cents, cost_cents, stock, active) VALUES (?, 'Parafuso', ?, 'un', ?, 55555, ?, ?)",
      companyId, `P${seq}`, price, stock, active,
    ).lastInsertRowid,
  );
  if (tier) {
    run(db, "INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents) VALUES (?, ?, ?, ?)", companyId, id, tier[0], tier[1]);
  }
  if (photo) run(db, "INSERT INTO product_images (product_id, mime, bytes, content_hash) VALUES (?, 'image/png', ?, 'abc123')", id, PNG);
  return id;
}

const buyer = (productId, extra = {}) => ({
  nome: "Ana",
  whatsapp: "65999990000",
  items: [{ productId, quantity: 1 }],
  ...extra,
});

const post = (slug, body, ip = "203.0.113.7") =>
  new Request(`https://flow.gumovibetech.com.br/api/loja/${slug}/pedido`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

// ---------------------------------------------------------------------------
// Upgrade de schema
// ---------------------------------------------------------------------------
test("upgrade incremental de qualquer versão (v3 em diante) não cria empresa para vendedor convidado", async () => {
  for (let version = 3; version < SCHEMA_VERSION; version += 1) {
    const db = await freshDb();
    run(db, "INSERT INTO company (id, name) VALUES (1, 'Empresa Legada')");
    const companyId = seedStore(db);
    const guest = Number(
      run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Vendedora', 'v@loja.com.br', 'h')").lastInsertRowid,
    );
    run(db, "INSERT INTO company_users (company_id, user_id) VALUES (?, ?)", companyId, guest);
    run(db, "UPDATE app_meta SET value = ? WHERE key = 'schema_version'", String(version));

    await ensureSchema(db, {});

    assert.equal(count(db, "companies"), 1, `upgrade da v${version} criou empresa fantasma`);
    assert.equal(one(db, "SELECT value FROM app_meta WHERE key = 'schema_version'").value, String(SCHEMA_VERSION));
  }
});

// ---------------------------------------------------------------------------
// Preço "Sob consulta"
// ---------------------------------------------------------------------------
test('"Sob consulta": nenhum preço, faixa ou custo sai do servidor', async () => {
  const db = await freshDb();
  const companyId = seedStore(db, { exibirPreco: 0 });
  addProduct(db, companyId, { tier: [10, 87654] });
  const [product] = await loadPublicProducts(db, companyId, { exibirPreco: false });
  assert.equal(product.price_cents, null);
  assert.deepEqual(product.tiers, []);
  assert.doesNotMatch(JSON.stringify(product), /98765|87654|55555/);
});

test("sem a opção exibirPreco o padrão é não expor preço", async () => {
  const db = await freshDb();
  const companyId = seedStore(db);
  addProduct(db, companyId);
  assert.equal((await loadPublicProducts(db, companyId))[0].price_cents, null);
});

test("com preço visível a vitrine recebe preço e faixas, nunca o custo", async () => {
  const db = await freshDb();
  const companyId = seedStore(db);
  addProduct(db, companyId, { tier: [10, 87654] });
  const [product] = await loadPublicProducts(db, companyId, { exibirPreco: true });
  assert.equal(product.price_cents, 98765);
  assert.equal(product.tiers[0].unit_price_cents, 87654);
  assert.doesNotMatch(JSON.stringify(product), /55555/);
});

test("a página da loja repassa a opção de preço e carrega o CSS", () => {
  const page = read("app/loja/[slug]/page.js");
  assert.match(page, /exibirPreco: company\.catalogoExibirPreco/);
  assert.match(page, /import "\.\/loja\.css"/);
});

// ---------------------------------------------------------------------------
// Foto e logo públicas
// ---------------------------------------------------------------------------
test("foto pública: só produto ativo da loja do slug, com URL que não passa pela área logada", async () => {
  const db = await freshDb();
  const a = seedStore(db, { slug: "loja-a" });
  const b = seedStore(db, { slug: "loja-b" });
  const visible = addProduct(db, a, { photo: true });
  const inactive = addProduct(db, a, { photo: true, active: 0 });
  const other = addProduct(db, b, { photo: true });

  const photo = await loadStoreProductPhoto(db, { slug: "loja-a", productId: visible });
  assert.deepEqual([...photo.bytes], [...PNG]);
  assert.equal(await loadStoreProductPhoto(db, { slug: "loja-a", productId: inactive }), null);
  assert.equal(await loadStoreProductPhoto(db, { slug: "loja-a", productId: other }), null);
  assert.equal(await loadStoreProductPhoto(db, { slug: "loja-a", productId: "x" }), null);

  const [product] = await loadPublicProducts(db, a, { slug: "loja-a" });
  assert.equal(product.photo_url, `/loja/loja-a/foto/${visible}?v=abc123`);
});

test("foto pública respeita catálogo desligado e a opção de ocultar sem estoque", async () => {
  const db = await freshDb();
  const off = seedStore(db, { slug: "loja-off", ativo: 0 });
  const hidden = seedStore(db, { slug: "loja-hidden", ocultar: 1 });
  const p1 = addProduct(db, off, { photo: true });
  const p2 = addProduct(db, hidden, { photo: true, stock: 0 });
  assert.equal(await loadStoreProductPhoto(db, { slug: "loja-off", productId: p1 }), null);
  assert.equal(await loadStoreProductPhoto(db, { slug: "loja-hidden", productId: p2 }), null);
});

test("produto sem foto vem sem URL (a vitrine mostra o espaço reservado)", async () => {
  const db = await freshDb();
  const companyId = seedStore(db);
  addProduct(db, companyId);
  assert.equal((await loadPublicProducts(db, companyId, { slug: "loja-sol" }))[0].photo_url, null);
});

test("logo pública: só da loja ativa do slug", async () => {
  const db = await freshDb();
  seedStore(db, { slug: "com-logo", logo: PNG });
  seedStore(db, { slug: "sem-logo" });
  seedStore(db, { slug: "desligada", ativo: 0, logo: PNG });
  const logo = await loadStoreLogo(db, "com-logo");
  assert.equal(logo.mime, "image/png");
  assert.deepEqual([...logo.bytes], [...PNG]);
  assert.equal(await loadStoreLogo(db, "sem-logo"), null);
  assert.equal(await loadStoreLogo(db, "desligada"), null);
});

test("rotas públicas de foto e logo usam runtime nodejs e não pedem login", () => {
  for (const file of ["app/loja/[slug]/foto/[id]/route.js", "app/loja/[slug]/logo/route.js"]) {
    const route = read(file);
    assert.match(route, /export const runtime = "nodejs"/, file);
    assert.doesNotMatch(route, /requireUser|getUser/, file);
  }
  assert.doesNotMatch(read("app/loja/[slug]/vitrine-page.js"), /\/empresa\/logo|\/produtos\//);
});

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------
test("WhatsApp da loja não duplica o 55", () => {
  assert.equal(buildStoreWhatsAppUrl("5565999990000"), "https://wa.me/5565999990000");
  assert.equal(buildStoreWhatsAppUrl("65999990000", "Olá!"), "https://wa.me/5565999990000?text=Ol%C3%A1!");
  assert.equal(buildStoreWhatsAppUrl("55999990000"), "https://wa.me/5555999990000"); // DDD 55 (RS)
  assert.equal(buildStoreWhatsAppUrl(null), "");
  for (const file of ["app/loja/[slug]/vitrine-page.js", "app/loja/[slug]/checkout-modal.js", "app/(app)/pedidos/[id]/page.js"]) {
    assert.doesNotMatch(read(file), /wa\.me\/55\$/, file);
  }
});

test("máscara do WhatsApp aceita o +55 do preenchimento automático", () => {
  assert.equal(maskBrazilPhone("+55 65 99999-0000"), "(65) 99999-0000");
  assert.equal(maskBrazilPhone("65999990000"), "(65) 99999-0000");
  assert.equal(maskBrazilPhone("6533330000"), "(65) 3333-0000");
  assert.equal(maskBrazilPhone("65"), "65");
});

// ---------------------------------------------------------------------------
// Carrinho
// ---------------------------------------------------------------------------
const cartProduct = { id: 1, price_cents: 200, tiers: [{ min_qty: 12, unit_price_cents: 180 }] };

test("carrinho: somar quantidades do mesmo produto aplica a faixa de atacado no total", () => {
  let cart = addToCart([], cartProduct, 6);
  assert.equal(cartTotalCents(cart), 1200);
  cart = addToCart(cart, cartProduct, 6);
  assert.equal(cart.length, 1);
  assert.equal(cartTotalCents(cart), 12 * 180);
  assert.equal(cartTotalCents(setCartQuantity(cart, 1, 2)), 400);
});

test("a confirmação do pedido fica na página, fora da gaveta que fecha ao enviar", () => {
  assert.doesNotMatch(read("app/loja/[slug]/carrinho-drawer.js"), /CheckoutModal/);
  assert.match(read("app/loja/[slug]/vitrine-page.js"), /<CheckoutModal/);
});

// ---------------------------------------------------------------------------
// Rate limit
// ---------------------------------------------------------------------------
test("rate limit: IP guardado só como SHA-256 com o segredo do servidor", async () => {
  const db = await freshDb();
  await claimCatalogIpAttempt(db, { slug: "loja-sol", ip: "203.0.113.7", secret: "s3", nowMs: NOW });
  const { key } = one(db, "SELECT key FROM auth_rate_limits");
  assert.equal(key, `cat:ip:loja-sol:${await hashVisitorIp("203.0.113.7", "s3")}`);
  assert.doesNotMatch(key, /203\.0/);
});

test("rate limit por IP: 5 por hora, inclusive em rajada, e libera na janela seguinte", async () => {
  const db = await freshDb();
  const claim = (nowMs) => claimCatalogIpAttempt(db, { slug: "loja-sol", ip: "1.1.1.1", secret: "s", nowMs });
  const burst = await Promise.all(Array.from({ length: 9 }, () => claim(NOW)));
  assert.equal(burst.filter((r) => r.allowed).length, 5);
  assert.ok(burst.at(-1).retryAfterMinutes > 0);
  assert.equal((await claim(NOW + 61 * 60_000)).allowed, true);
});

test("teto por loja: vários IPs não passam do limite e outra loja não é afetada", async () => {
  const db = await freshDb();
  const results = await Promise.all(
    Array.from({ length: CATALOG_MAX_PER_STORE + 10 }, () => claimCatalogStoreSlot(db, { slug: "loja-sol", nowMs: NOW })),
  );
  assert.equal(results.filter((r) => r.allowed).length, CATALOG_MAX_PER_STORE);
  assert.equal((await claimCatalogStoreSlot(db, { slug: "loja-lua", nowMs: NOW })).allowed, true);
});

test("contadores vencidos da vitrine são apagados; os de login ficam", async () => {
  const db = await freshDb();
  run(db, "INSERT INTO auth_rate_limits (key, attempts, window_started_at) VALUES ('cat:loja-sol:1x2y', 3, '2026-12-20 10:00:00')");
  run(db, "INSERT INTO auth_rate_limits (key, attempts, window_started_at) VALUES ('login:ip:1.1.1.1', 3, '2026-12-20 10:00:00')");
  await claimCatalogStoreSlot(db, { slug: "loja-sol", nowMs: NOW });
  const keys = db.sqlite.prepare("SELECT key FROM auth_rate_limits ORDER BY key").all().map((r) => r.key);
  assert.deepEqual(keys, ["cat:store:loja-sol", "login:ip:1.1.1.1"]);
});

test("POST do pedido: 200 com o número, 429 ao estourar o IP e nada criado depois disso", async () => {
  const db = await freshDb();
  const companyId = seedStore(db, { whatsapp: "5565999990000" });
  const productId = addProduct(db, companyId);
  const send = () => handleCatalogOrder(db, { slug: "loja-sol", request: post("loja-sol", buyer(productId)), secret: "s", nowMs: NOW });
  const first = await send();
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { ok: true, orderNumber: 1, companyWhatsapp: "5565999990000" });
  for (let i = 0; i < 4; i += 1) assert.equal((await send()).status, 200);
  const blocked = await send();
  assert.equal(blocked.status, 429);
  assert.ok(blocked.retryAfterSec > 0);
  assert.equal(count(db, "orders"), 5);
});

test("POST do pedido: teto da loja responde 429 mesmo com IP novo", async () => {
  const db = await freshDb();
  const companyId = seedStore(db);
  const productId = addProduct(db, companyId);
  for (let i = 0; i < CATALOG_MAX_PER_STORE; i += 1) await claimCatalogStoreSlot(db, { slug: "loja-sol", nowMs: NOW });
  const res = await handleCatalogOrder(db, { slug: "loja-sol", request: post("loja-sol", buyer(productId), "9.9.9.9"), secret: "s", nowMs: NOW });
  assert.equal(res.status, 429);
  assert.equal(count(db, "orders"), 0);
});

test("POST do pedido: loja inexistente 404 e corpo inválido 400", async () => {
  const db = await freshDb();
  seedStore(db);
  const send = (slug, body) => handleCatalogOrder(db, { slug, request: post(slug, body), secret: "s", nowMs: NOW });
  assert.equal((await send("nao-existe", {})).status, 404);
  assert.equal((await send("loja-sol", "{")).status, 400);
  assert.equal((await send("loja-sol", "null")).status, 400);
});

// ---------------------------------------------------------------------------
// Cliente reaproveitado
// ---------------------------------------------------------------------------
test("pedido da loja reaproveita o cliente da empresa pelo telefone, com ou sem 55 e máscara", async () => {
  const db = await freshDb();
  const companyId = seedStore(db);
  const productId = addProduct(db, companyId);
  const clientId = Number(run(db, "INSERT INTO clients (company_id, name, phone) VALUES (?, 'Ana Souza ME', '+55 (65) 99999-0000')", companyId).lastInsertRowid);
  const a = await createCatalogoDraft(db, companyId, buyer(productId));
  const b = await createCatalogoDraft(db, companyId, buyer(productId, { nome: "Aninha", whatsapp: "5565999990000" }));
  assert.equal(count(db, "clients"), 1);
  for (const draft of [a, b]) {
    assert.equal(Number(one(db, "SELECT client_id FROM orders WHERE id = ?", draft.orderId).client_id), clientId);
  }
  assert.equal(one(db, "SELECT name FROM clients").name, "Ana Souza ME", "o cadastro da equipe não é alterado");
  assert.equal(one(db, "SELECT nome FROM catalogo_pedidos ORDER BY id DESC").nome, "Aninha");
});

test("cliente de outra empresa ou desativado não é reaproveitado", async () => {
  const db = await freshDb();
  const companyId = seedStore(db, { slug: "loja-a" });
  const otherId = seedStore(db, { slug: "loja-b" });
  const productId = addProduct(db, companyId);
  run(db, "INSERT INTO clients (company_id, name, phone) VALUES (?, 'Outra', '65999990000')", otherId);
  run(db, "INSERT INTO clients (company_id, name, phone, active) VALUES (?, 'Inativa', '65999990000', 0)", companyId);
  await createCatalogoDraft(db, companyId, buyer(productId));
  await createCatalogoDraft(db, companyId, buyer(productId));
  assert.equal(count(db, "clients"), 3);
});

test("dois pedidos simultâneos do mesmo telefone criam um cliente só", async () => {
  const db = await freshDb();
  const companyId = seedStore(db);
  const productId = addProduct(db, companyId);
  const drafts = await Promise.all([1, 2].map(() => createCatalogoDraft(db, companyId, buyer(productId))));
  assert.ok(drafts.every((d) => d.ok));
  assert.equal(count(db, "clients"), 1);
});

// ---------------------------------------------------------------------------
// Health Score
// ---------------------------------------------------------------------------
test("Health Score: pedido anônimo só conta depois que a equipe trata", async () => {
  const db = await freshDb();
  const companyId = seedStore(db);
  const clientId = Number(run(db, "INSERT INTO clients (company_id, name) VALUES (?, 'C')", companyId).lastInsertRowid);
  const add = (number, origin, created, updated = created) =>
    run(db, "INSERT INTO orders (company_id, number, client_id, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", companyId, number, clientId, origin, created, updated);
  const activity = async () => (await aggregateCompanyActivity(db, { now: new Date(NOW) }))[0];

  add(1, "catalogo_online", "2026-12-21 10:00:00");
  assert.equal((await activity()).actions_7d, 0);
  assert.equal((await activity()).last_activity_at, null);

  add(2, null, "2026-12-18 10:00:00");
  assert.equal((await activity()).actions_7d, 1);
  assert.equal((await activity()).last_activity_at, "2026-12-18T10:00:00Z");

  run(db, "UPDATE orders SET status = 'aprovado', updated_at = '2026-12-22 09:00:00' WHERE number = 1");
  assert.equal((await activity()).actions_7d, 2);
  assert.equal((await activity()).last_activity_at, "2026-12-22T09:00:00Z");
});
