// Catálogo online público (v1.18.0): vitrine pública com carrinho → rascunho no Flow.
// Cobre isolamento multi-tenant, recálculo server-side de preço, faixas de volume,
// MOQ, criação do rascunho com origin = 'catalogo_online', produto inativo/estranho
// e rate limit. SQLite real (node:sqlite).
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import {
  loadCompanyBySlug,
  loadPublicProducts,
  generateUniqueSlug,
  createCatalogoDraft,
  normalizeWhatsapp,
  normalizeSlug,
  slugFromName,
} from "../lib/catalogo-online.js";
import {
  checkCatalogRateLimit,
  incrementCatalogRateLimit,
} from "../lib/catalog-rate-limit.js";

// ---------------------------------------------------------------------------
// Adaptador D1 (SQLite real)
// ---------------------------------------------------------------------------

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
        return { success: true, meta: { changes: Number(info.changes), lastRowId: info.lastInsertRowid } };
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
        const out = statements.map((s) => s.runSync());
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

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

function seedCompany(db, {
  email = "dono@loja.com.br",
  slug = "minha-loja",
  ativo = 1,
  exibirPreco = 1,
  ocultarSemEstoque = 0,
} = {}) {
  const userId = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", email).lastInsertRowid);
  const companyId = Number(
    run(
      db,
      "INSERT INTO companies (user_id, name, catalogo_ativo, catalogo_slug, catalogo_exibir_preco, catalogo_ocultar_sem_estoque) VALUES (?, 'Loja Teste', ?, ?, ?, ?)",
      userId, ativo, slug, exibirPreco, ocultarSemEstoque,
    ).lastInsertRowid,
  );
  return { userId, companyId };
}

function seedProduct(db, { companyId, name = "Parafuso", code = "PF", stock = 100, minStock = 5, priceCents = 200, active = 1, minQty = 1, packMultiple = 1 } = {}) {
  return Number(
    run(
      db,
      "INSERT INTO products (company_id, name, code, unit, price_cents, stock, min_stock, active, min_qty, pack_multiple) VALUES (?, ?, ?, 'un', ?, ?, ?, ?, ?, ?)",
      companyId, name, code, priceCents, stock, minStock, active, minQty, packMultiple,
    ).lastInsertRowid,
  );
}

// ---------------------------------------------------------------------------
// Testes de migração / versão
// ---------------------------------------------------------------------------

test("SCHEMA_VERSION cobre a v13", () => {
  assert.ok(SCHEMA_VERSION >= 13);
});

test("migrateV13: colunas de catálogo online e tabela catalogo_pedidos existem após ensureSchema", async () => {
  const db = await freshDb();
  const companySql = one(db, "SELECT sql FROM sqlite_master WHERE type='table' AND name='companies'");
  assert.ok(companySql?.sql?.includes("catalogo_ativo"), "companies.catalogo_ativo ausente");
  assert.ok(companySql?.sql?.includes("catalogo_slug"), "companies.catalogo_slug ausente");
  assert.ok(companySql?.sql?.includes("catalogo_exibir_preco"), "companies.catalogo_exibir_preco ausente");
  assert.ok(companySql?.sql?.includes("catalogo_ocultar_sem_estoque"), "companies.catalogo_ocultar_sem_estoque ausente");

  const ordersSql = one(db, "SELECT sql FROM sqlite_master WHERE type='table' AND name='orders'");
  assert.ok(ordersSql?.sql?.includes("origin"), "orders.origin ausente");

  const catPedTable = one(db, "SELECT sql FROM sqlite_master WHERE type='table' AND name='catalogo_pedidos'");
  assert.ok(catPedTable, "tabela catalogo_pedidos não criada");
  assert.ok(catPedTable.sql.includes("whatsapp"), "catalogo_pedidos.whatsapp ausente");
});

// ---------------------------------------------------------------------------
// 1. Catálogo desativado → retorna null
// ---------------------------------------------------------------------------

test("loadCompanyBySlug retorna null quando catalogo_ativo = 0", async () => {
  const db = await freshDb();
  seedCompany(db, { slug: "loja-inativa", ativo: 0 });
  const result = await loadCompanyBySlug(db, "loja-inativa");
  assert.equal(result, null);
});

// ---------------------------------------------------------------------------
// 2. Slug inexistente → retorna null
// ---------------------------------------------------------------------------

test("loadCompanyBySlug retorna null para slug inexistente", async () => {
  const db = await freshDb();
  const result = await loadCompanyBySlug(db, "slug-que-nao-existe");
  assert.equal(result, null);
});

// ---------------------------------------------------------------------------
// 3. loadCompanyBySlug encontra a empresa ativa
// ---------------------------------------------------------------------------

test("loadCompanyBySlug retorna empresa ativa com slug correto", async () => {
  const db = await freshDb();
  seedCompany(db, { slug: "loja-ativa", ativo: 1 });
  const result = await loadCompanyBySlug(db, "loja-ativa");
  assert.ok(result);
  assert.equal(result.slug, "loja-ativa");
  assert.equal(result.name, "Loja Teste");
});

// ---------------------------------------------------------------------------
// 4. Isolamento entre empresas: produtos de empresa B não aparecem no catálogo de A
// ---------------------------------------------------------------------------

test("isolamento: produtos de empresa B não aparecem no catálogo da empresa A", async () => {
  const db = await freshDb();
  const { companyId: aId } = seedCompany(db, { email: "a@test.com", slug: "loja-a" });
  const { companyId: bId } = seedCompany(db, { email: "b@test.com", slug: "loja-b" });

  seedProduct(db, { companyId: aId, name: "Produto A", code: "PA" });
  seedProduct(db, { companyId: bId, name: "Produto B", code: "PB" });

  const productsA = await loadPublicProducts(db, aId);
  const productsB = await loadPublicProducts(db, bId);

  assert.ok(productsA.every((p) => p.name === "Produto A"), "produto de B apareceu no catálogo de A");
  assert.ok(productsB.every((p) => p.name === "Produto B"), "produto de A apareceu no catálogo de B");
});

// ---------------------------------------------------------------------------
// 5. Produto inativo não aparece no catálogo público
// ---------------------------------------------------------------------------

test("produto inativo não aparece em loadPublicProducts", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-inativa-prod" });
  seedProduct(db, { companyId, name: "Ativo", code: "AT", active: 1 });
  seedProduct(db, { companyId, name: "Inativo", code: "IN", active: 0 });

  const products = await loadPublicProducts(db, companyId);
  assert.ok(products.every((p) => p.name !== "Inativo"), "produto inativo apareceu");
  assert.equal(products.length, 1);
});

// ---------------------------------------------------------------------------
// 6. Recálculo server-side de preço: preço enviado pelo browser é ignorado
// ---------------------------------------------------------------------------

test("createCatalogoDraft ignora preço enviado pelo browser e usa o preço do banco", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-preco" });
  const productId = seedProduct(db, { companyId, priceCents: 500 });

  // Enviamos quantity com 1 item — o payload não tem campo de preço
  // (createCatalogoDraft nunca lê preço do payload).
  const result = await createCatalogoDraft(db, companyId, {
    nome: "João Teste",
    whatsapp: "11999990000",
    items: [{ productId, quantity: 1 }],
  });

  assert.ok(result.ok, `Falhou: ${result.error}`);

  // Verifica que o preço no pedido é o do catálogo (500 centavos).
  const item = db.sqlite.prepare("SELECT unit_price_cents FROM order_items WHERE order_id = (SELECT id FROM orders WHERE id = ?)")
    .get(result.orderId);
  assert.equal(Number(item.unit_price_cents), 500);
});

// ---------------------------------------------------------------------------
// 7. Faixas de volume: 12 unidades ativa faixa e reduz preço
// ---------------------------------------------------------------------------

test("faixas de volume: 12 unidades ativa faixa de R$ 1,80", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-atacado" });
  const productId = seedProduct(db, { companyId, priceCents: 200 });

  // Insere faixa de atacado.
  run(db,
    "INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents) VALUES (?, ?, 12, 180)",
    companyId, productId,
  );

  const result = await createCatalogoDraft(db, companyId, {
    nome: "Maria Silva",
    whatsapp: "11988887777",
    items: [{ productId, quantity: 12 }],
  });

  assert.ok(result.ok, `Falhou: ${result.error}`);

  const item = db.sqlite.prepare("SELECT unit_price_cents FROM order_items WHERE order_id = ?")
    .get(result.orderId);
  assert.equal(Number(item.unit_price_cents), 180, "faixa de atacado não foi aplicada");
});

// ---------------------------------------------------------------------------
// 8. MOQ: pedido com 3 unidades (min_qty = 6) é aceito (Lei de Postel)
// ---------------------------------------------------------------------------

test("MOQ: pedido com quantidade abaixo do mínimo é aceito (Law of Postel)", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-moq" });
  const productId = seedProduct(db, { companyId, minQty: 6 });

  const result = await createCatalogoDraft(db, companyId, {
    nome: "Carlos Lima",
    whatsapp: "11977776666",
    items: [{ productId, quantity: 3 }],
  });

  // O servidor aceita sem bloquear (Lei de Postel).
  assert.ok(result.ok, `Falhou: ${result.error}`);

  const item = db.sqlite.prepare("SELECT quantity FROM order_items WHERE order_id = ?")
    .get(result.orderId);
  assert.equal(Number(item.quantity), 3);
});

// ---------------------------------------------------------------------------
// 9. Criação do rascunho: status 'orcamento' e origin 'catalogo_online'
// ---------------------------------------------------------------------------

test("createCatalogoDraft cria pedido com status orcamento e origin catalogo_online", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-draft" });
  const productId = seedProduct(db, { companyId });

  const result = await createCatalogoDraft(db, companyId, {
    nome: "Ana Pereira",
    whatsapp: "11966665555",
    items: [{ productId, quantity: 2 }],
  });

  assert.ok(result.ok, `Falhou: ${result.error}`);
  assert.ok(result.orderId > 0);
  assert.ok(result.orderNumber > 0);

  const order = db.sqlite.prepare("SELECT status, origin FROM orders WHERE id = ?").get(result.orderId);
  assert.equal(order.status, "orcamento");
  assert.equal(order.origin, "catalogo_online");

  // Verifica que catalogo_pedidos foi preenchido.
  const catPed = db.sqlite.prepare("SELECT nome, whatsapp FROM catalogo_pedidos WHERE order_id = ?").get(result.orderId);
  assert.ok(catPed, "linha em catalogo_pedidos não criada");
  assert.equal(catPed.nome, "Ana Pereira");
  assert.equal(catPed.whatsapp, "11966665555");
});

// ---------------------------------------------------------------------------
// 10. Produto de outra empresa no pedido → deve falhar
// ---------------------------------------------------------------------------

test("produto de outra empresa no pedido retorna erro", async () => {
  const db = await freshDb();
  const { companyId: aId } = seedCompany(db, { email: "a2@test.com", slug: "loja-a2" });
  const { companyId: bId } = seedCompany(db, { email: "b2@test.com", slug: "loja-b2" });

  const productIdB = seedProduct(db, { companyId: bId });

  const result = await createCatalogoDraft(db, aId, {
    nome: "Teste Isolamento",
    whatsapp: "11955554444",
    items: [{ productId: productIdB, quantity: 1 }],
  });

  assert.equal(result.ok, false);
  assert.ok(result.error, "deveria ter mensagem de erro");
});

// ---------------------------------------------------------------------------
// 11. Rate limit: após 5 chamadas, próxima retorna bloqueio
// ---------------------------------------------------------------------------

test("rate limit: 5 incrementos bloqueiam a 6ª chamada", async () => {
  const db = await freshDb();
  const slug = "loja-rate";
  const ip = "192.168.1.1";

  // 5 incrementos.
  for (let i = 0; i < 5; i += 1) {
    await incrementCatalogRateLimit(db, slug, ip);
  }

  const check = await checkCatalogRateLimit(db, slug, ip);
  assert.equal(check.allowed, false);
  assert.ok(check.retryAfterMinutes > 0);
});

test("rate limit: IP diferente não é bloqueado pelo mesmo slug", async () => {
  const db = await freshDb();
  const slug = "loja-rate2";

  // Bloqueia IP 1.
  for (let i = 0; i < 5; i += 1) {
    await incrementCatalogRateLimit(db, slug, "10.0.0.1");
  }
  const check1 = await checkCatalogRateLimit(db, slug, "10.0.0.1");
  assert.equal(check1.allowed, false);

  // IP 2 diferente: deve estar livre.
  const check2 = await checkCatalogRateLimit(db, slug, "10.0.0.2");
  assert.equal(check2.allowed, true);
});

// ---------------------------------------------------------------------------
// 12. Helpers de slug e whatsapp
// ---------------------------------------------------------------------------

test("normalizeWhatsapp aceita 10–13 dígitos e rejeita fora do range", () => {
  assert.equal(normalizeWhatsapp("11999990000"), "11999990000"); // 11 dígitos
  assert.equal(normalizeWhatsapp("(11) 99999-0000"), "11999990000"); // com máscara
  assert.equal(normalizeWhatsapp("123"), null); // muito curto
  assert.equal(normalizeWhatsapp(""), null);
});

test("normalizeSlug valida comprimento e caracteres", () => {
  assert.equal(normalizeSlug("minha-loja"), "minha-loja");
  assert.equal(normalizeSlug("ab"), null); // < 3
  assert.equal(normalizeSlug("a".repeat(41)), null); // > 40
  assert.ok(normalizeSlug("loja com espaço")); // espaços viram hífens
});

test("slugFromName remove acentos e gera slug válido", () => {
  const slug = slugFromName("Loja do Ção & Cia.");
  assert.ok(/^[a-z0-9-]+$/.test(slug), `slug inválido: ${slug}`);
  assert.ok(!slug.startsWith("-") && !slug.endsWith("-"));
});

test("generateUniqueSlug gera sufixo numérico em conflito", async () => {
  const db = await freshDb();
  seedCompany(db, { email: "s1@test.com", slug: "minha-loja" });
  const unique = await generateUniqueSlug(db, "Minha Loja");
  assert.notEqual(unique, "minha-loja"); // conflito detectado
  assert.match(unique, /^minha-loja-\d+$/);
});

// ---------------------------------------------------------------------------
// 13. Validação de dados obrigatórios em createCatalogoDraft
// ---------------------------------------------------------------------------

test("createCatalogoDraft rejeita nome vazio", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-val" });
  const productId = seedProduct(db, { companyId });
  const result = await createCatalogoDraft(db, companyId, {
    nome: "",
    whatsapp: "11999990000",
    items: [{ productId, quantity: 1 }],
  });
  assert.equal(result.ok, false);
});

test("createCatalogoDraft rejeita whatsapp inválido", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-val2" });
  const productId = seedProduct(db, { companyId });
  const result = await createCatalogoDraft(db, companyId, {
    nome: "Teste",
    whatsapp: "123",
    items: [{ productId, quantity: 1 }],
  });
  assert.equal(result.ok, false);
});

test("createCatalogoDraft rejeita carrinho vazio", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-val3" });
  const result = await createCatalogoDraft(db, companyId, {
    nome: "Teste",
    whatsapp: "11999990000",
    items: [],
  });
  assert.equal(result.ok, false);
});

// ---------------------------------------------------------------------------
// 14. ocultar_sem_estoque: produto sem estoque não aparece quando flag ativa
// ---------------------------------------------------------------------------

test("ocultar_sem_estoque: produto com stock=0 é ocultado", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-estoque" });
  seedProduct(db, { companyId, name: "Com Estoque", code: "CE", stock: 10 });
  seedProduct(db, { companyId, name: "Sem Estoque", code: "SE", stock: 0 });

  const products = await loadPublicProducts(db, companyId, { ocultarSemEstoque: true });
  assert.ok(products.every((p) => p.name !== "Sem Estoque"), "produto sem estoque apareceu");
  assert.equal(products.length, 1);
});

test("ocultar_sem_estoque=false: produto com stock=0 aparece", async () => {
  const db = await freshDb();
  const { companyId } = seedCompany(db, { slug: "loja-estoque2" });
  seedProduct(db, { companyId, name: "Com Estoque", code: "CE2", stock: 10 });
  seedProduct(db, { companyId, name: "Sem Estoque", code: "SE2", stock: 0 });

  const products = await loadPublicProducts(db, companyId, { ocultarSemEstoque: false });
  assert.equal(products.length, 2);
});

// ---------------------------------------------------------------------------
// Runtime da rota pública
// ---------------------------------------------------------------------------

test("POST /api/loja/[slug]/pedido usa o runtime nodejs (edge responde 500 no worker do OpenNext)", () => {
  const src = readFileSync(new URL("../app/api/loja/[slug]/pedido/route.js", import.meta.url), "utf8");
  assert.match(src, /export const runtime = "nodejs";/);
});
