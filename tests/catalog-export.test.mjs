// Catálogo de produtos em PDF (v1.17.0): opções, prévia, preço (engine do cliente),
// isolamento por empresa, link leve e teste de layout com 10 e 60 produtos.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { PDFDocument } from "pdf-lib";
import { ensureSchema } from "../lib/db.js";
import {
  catalogFileName,
  catalogPreview,
  catalogQuery,
  catalogShareMessage,
  createCatalogLink,
  findCatalogLink,
  LARGE_CATALOG,
  loadCatalogProducts,
  normalizeCatalogOptions,
  packagingLine,
  priceCatalogProducts,
  selectCatalogProducts,
} from "../lib/catalog-export.js";
import { BOTTOM, buildCatalogPdf, GRID, LIST } from "../lib/catalog-pdf-layout.js";
import { PAGE } from "../lib/order-pdf-layout.js";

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
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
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

function seedCompany(db, email = "dono@cat.com.br") {
  const userId = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", email).lastInsertRowid);
  const companyId = Number(run(db, "INSERT INTO companies (user_id, name) VALUES (?, 'Loja Catálogo')", userId).lastInsertRowid);
  const product = (name, code, category, price, stock, extra = {}) =>
    Number(
      run(
        db,
        "INSERT INTO products (company_id, name, code, category, price_cents, cost_cents, stock, active, sku) VALUES (?, ?, ?, ?, ?, 99, ?, ?, ?)",
        companyId,
        name,
        `${code}-${email}`,
        category,
        price,
        stock,
        extra.active ?? 1,
        extra.sku ?? null,
      ).lastInsertRowid,
    );
  const ids = {
    lanterna: product("Lanterna", "LT", "Iluminação", 10000, 5),
    lampada: product("Lâmpada", "LP", "Iluminação", 2000, 0),
    alicate: product("Alicate", "AL", "Ferramentas", 5000, 3, { sku: "AL-1" }),
    inativo: product("Inativo", "IN", "Ferramentas", 100, 9, { active: 0 }),
  };
  const clientId = Number(
    run(db, "INSERT INTO clients (company_id, name, phone, default_discount_pct) VALUES (?, 'Cliente VIP', '65999990000', 10)", companyId)
      .lastInsertRowid,
  );
  run(
    db,
    "INSERT INTO cliente_produto_precos (company_id, cliente_id, produto_id, pricing_mode, fixed_price_cents) VALUES (?, ?, ?, 'fixed', 8000)",
    companyId,
    clientId,
    ids.lanterna,
  );
  return { userId, companyId, clientId, ids };
}

// ---------------------------------------------------------------------------
// Opções, prévia e preço
// ---------------------------------------------------------------------------
test("opções: padrões, várias categorias na URL, cliente obrigatório no modo cliente", () => {
  assert.deepEqual(normalizeCatalogOptions({}), {
    ok: true,
    options: { categories: [], inStockOnly: false, priceMode: "padrao", clientId: null, cover: true, toc: true, layout: "grade" },
  });
  const params = new URLSearchParams("cat=Iluminação&cat=Ferramentas&cat=iluminação&estoque=1&preco=nenhum&capa=0&sumario=0&layout=lista");
  assert.deepEqual(normalizeCatalogOptions(params).options, {
    categories: ["Iluminação", "Ferramentas"],
    inStockOnly: true,
    priceMode: "nenhum",
    clientId: null,
    cover: false,
    toc: false,
    layout: "lista",
  });
  assert.equal(normalizeCatalogOptions({ preco: "cliente" }).ok, false);
  assert.equal(normalizeCatalogOptions({ preco: "cliente", cliente: "7" }).options.clientId, 7);
  assert.equal(normalizeCatalogOptions({ preco: "xpto", layout: "mosaico" }).options.priceMode, "padrao");
  // Ida e volta pela query string.
  const options = normalizeCatalogOptions({ cat: ["A", "B"], estoque: "1", preco: "cliente", cliente: 3, capa: "0", layout: "lista" }).options;
  assert.deepEqual(normalizeCatalogOptions(new URLSearchParams(catalogQuery(options))).options, options);
});

test("prévia instantânea: contagem, categorias, páginas e aviso acima de 80 itens", () => {
  const products = [
    ...Array.from({ length: 50 }, () => ({ category: "A", stock: 1 })),
    ...Array.from({ length: 40 }, () => ({ category: "B", stock: 0 })),
  ];
  const big = catalogPreview(products, {});
  assert.deepEqual({ ...big, pages: undefined }, { count: 90, categories: 2, pages: undefined, large: true, tooLarge: false });
  assert.ok(big.pages >= 2 + Math.ceil(45 / 12));
  assert.deepEqual(catalogPreview(products, { inStockOnly: true }).count, 50);
  assert.equal(catalogPreview(products, { inStockOnly: true }).large, false);
  assert.ok(catalogPreview(products, { categories: ["b"], cover: false, toc: false, layout: "lista" }).pages >= 3);
  assert.equal(catalogPreview(products, { categories: ["Z"] }).pages, 0);
  assert.equal(LARGE_CATALOG, 80);
  assert.equal(selectCatalogProducts([{ category: "" , stock: 1 }], { categories: ["Geral"] }).length, 1);
});

test("preço: padrão, sem preço e tabela do cliente pela engine oficial", () => {
  const products = [
    { id: 1, price_cents: 10000 },
    { id: 2, price_cents: 2000 },
  ];
  assert.deepEqual(priceCatalogProducts(products, { priceMode: "padrao" }).map((p) => [p.priceCents, p.listPriceCents]), [
    [10000, null],
    [2000, null],
  ]);
  assert.deepEqual(priceCatalogProducts(products, { priceMode: "nenhum" }).map((p) => p.priceCents), [null, null]);
  const pricing = { defaultDiscountPct: 10, rules: { 1: { pricing_mode: "fixed", fixed_price_cents: 8000 } } };
  assert.deepEqual(
    priceCatalogProducts(products, { priceMode: "cliente", pricing }).map((p) => [p.priceCents, p.listPriceCents, p.priceSource]),
    [
      [8000, 10000, "rule_fixed"],
      [1800, 2000, "client_default"],
    ],
  );
  assert.equal(packagingLine({ unit: "cx", pack_multiple: 12, min_qty: 24 }), "Unidade: cx · Caixa c/ 12 cx · Pedido mín. 24 cx");
  assert.equal(packagingLine({}), "Unidade: un");
  assert.equal(catalogFileName("Loja Gumô & Cia", "2026-12-21"), "catalogo-loja-gumo-cia-2026-12-21.pdf");
  assert.match(catalogShareMessage({ companyName: "Loja", count: 3, clientName: "Ana", priceMode: "cliente", url: "https://x/c/1" }), /Olá, Ana![\s\S]*3 itens\) com a sua tabela de preços[\s\S]*https:\/\/x\/c\/1/);
});

test("carregar: só ativos da empresa, filtros, preço do cliente e sem custo", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const other = seedCompany(db, "outra@cat.com.br");

  const all = await loadCatalogProducts(db, { companyId: s.companyId, options: normalizeCatalogOptions({}).options });
  assert.deepEqual(all.products.map((p) => p.name), ["Alicate", "Lâmpada", "Lanterna"]);
  assert.ok(all.products.every((p) => !("cost_cents" in p)));

  const stock = await loadCatalogProducts(db, {
    companyId: s.companyId,
    options: normalizeCatalogOptions({ cat: "iluminação", estoque: "1" }).options,
  });
  assert.deepEqual(stock.products.map((p) => p.name), ["Lanterna"]);

  const vip = await loadCatalogProducts(db, {
    companyId: s.companyId,
    options: normalizeCatalogOptions({ preco: "cliente", cliente: s.clientId }).options,
  });
  assert.equal(vip.client.name, "Cliente VIP");
  assert.deepEqual(vip.products.map((p) => [p.name, p.priceCents]), [
    ["Alicate", 4500],
    ["Lâmpada", 1800],
    ["Lanterna", 8000],
  ]);

  // Cliente de outra empresa não vaza a tabela.
  const leak = await loadCatalogProducts(db, {
    companyId: s.companyId,
    options: normalizeCatalogOptions({ preco: "cliente", cliente: other.clientId }).options,
  });
  assert.deepEqual(leak, { ok: false, error: "Cliente não encontrado nesta empresa." });
});

test("link leve: token válido por 30 dias, isolado e recusado se expirado ou empresa arquivada", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const other = seedCompany(db, "outra@cat.com.br");
  const options = normalizeCatalogOptions({ cat: ["Iluminação"], preco: "cliente", cliente: s.clientId, layout: "lista" }).options;

  assert.deepEqual(
    await createCatalogLink(db, { companyId: s.companyId, options: { ...options, clientId: other.clientId } }),
    { ok: false, error: "Cliente não encontrado nesta empresa." },
  );
  const created = await createCatalogLink(db, { companyId: s.companyId, userId: s.userId, options });
  assert.equal(created.ok, true);
  assert.match(created.token, /^[a-f0-9]{32}$/);
  const days = one(db, "SELECT julianday(expires_at) - julianday(created_at) AS d FROM catalogo_links").d;
  assert.ok(Math.abs(days - 30) < 0.01);

  assert.deepEqual(await findCatalogLink(db, created.token), { companyId: s.companyId, options });
  assert.equal(await findCatalogLink(db, "nao-e-token"), null);

  run(db, "UPDATE companies SET archived_at = datetime('now') WHERE id = ?", s.companyId);
  assert.equal(await findCatalogLink(db, created.token), null);
  run(db, "UPDATE companies SET archived_at = NULL WHERE id = ?", s.companyId);
  run(db, "UPDATE catalogo_links SET expires_at = datetime('now', '-1 minute')");
  assert.equal(await findCatalogLink(db, created.token), null);
});

// ---------------------------------------------------------------------------
// Layout do PDF com 10 e 60 produtos
// ---------------------------------------------------------------------------
const CATEGORIES = ["Iluminação", "Ferramentas", "Elétrica", "Embalagens"];
// JPEG 1×1 branco mínimo (foto 1:1 padronizada).
const JPEG = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
    "base64",
  ),
);

// Mesma ordem do carregamento real (categoria em ordem pt-BR, depois inclusão).
const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });
function fakeProducts(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    name: i % 6 === 0 ? `Produto ${i + 1} com um nome comercial bem comprido para quebrar em várias linhas no card` : `Produto ${i + 1}`,
    code: `P-${i + 1}`,
    sku: i % 3 ? `SKU-${i + 1}` : "",
    category: CATEGORIES[i % CATEGORIES.length],
    unit: "un",
    pack_multiple: i % 5 === 0 ? 12 : 1,
    min_qty: i % 7 === 0 ? 24 : 1,
    priceCents: 1990 + i * 137,
    listPriceCents: i % 4 === 0 ? 2500 + i * 137 : null,
  })).sort((a, b) => collator.compare(a.category, b.category) || a.id - b.id);
}

function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

async function checkLayout(n, layout, { cover = true, toc = true } = {}) {
  const products = fakeProducts(n);
  const photos = new Map(products.filter((p) => p.id % 2).map((p) => [p.id, { bytes: JPEG, type: "image/jpeg" }]));
  const result = await buildCatalogPdf({
    company: { name: "Loja Gumô", cnpj: "11222333000181", whatsapp: "65999990000" },
    products,
    photos,
    options: { priceMode: "padrao", layout, cover, toc },
    generatedAt: "21/12/2026",
  });
  const parsed = await PDFDocument.load(result.bytes);
  assert.equal(parsed.getPageCount(), result.pageCount);
  // A prévia da tela conta exatamente as páginas que o PDF tem.
  const preview = catalogPreview(products.map((p) => ({ category: p.category, stock: 1 })), { layout, cover, toc });
  assert.equal(preview.pages, result.pageCount, `prévia ${preview.pages} × PDF ${result.pageCount}`);
  for (const page of parsed.getPages()) {
    assert.deepEqual([Math.round(page.getWidth()), Math.round(page.getHeight())], [Math.round(PAGE.width), Math.round(PAGE.height)]);
  }

  // Cada produto aparece exatamente uma vez, dentro da área útil e sem sobrepor outro card.
  assert.equal(result.placements.length, n);
  assert.deepEqual(new Set(result.placements.map((p) => p.productId)).size, n);
  for (const p of result.placements) {
    assert.ok(p.page > result.frontPages && p.page <= result.pageCount, `página ${p.page}`);
    assert.ok(p.x >= 40 - 0.01 && p.x + p.w <= PAGE.width - 40 + 0.01, `x ${p.x}`);
    assert.ok(p.y >= 60 && p.y + p.h <= BOTTOM + 0.01, `card cortado no pé da página: ${p.y + p.h}`);
  }
  for (let i = 0; i < result.placements.length; i += 1) {
    for (let j = i + 1; j < result.placements.length; j += 1) {
      const a = result.placements[i];
      const b = result.placements[j];
      if (a.page === b.page) assert.ok(!overlaps(a, b), `cards ${a.productId} e ${b.productId} sobrepostos`);
    }
  }
  // Grade: no máximo 2 por linha; lista: 1 por linha.
  if (layout === "grade") {
    assert.ok(result.placements.every((p) => Math.abs(p.h - GRID.cardH) < 0.01));
    assert.equal(new Set(result.placements.map((p) => Math.round(p.x))).size, 2);
  } else {
    assert.ok(result.placements.every((p) => Math.abs(p.h - LIST.rowH) < 0.01));
  }

  // Sumário aponta para a página real em que a categoria começa.
  assert.equal(result.categoryPages.length, Math.min(n, CATEGORIES.length));
  for (const category of result.categoryPages) {
    const first = products.find((p) => p.category === category.name);
    const placed = result.placements.find((p) => p.productId === first.id);
    assert.equal(category.page, placed.page, `sumário de ${category.name}`);
  }
  return result;
}

test("layout com 10 produtos: grade e lista, capa + sumário", async () => {
  const grade = await checkLayout(10, "grade");
  assert.equal(grade.frontPages, 2);
  assert.equal(grade.pageCount, 4);
  const lista = await checkLayout(10, "lista");
  assert.equal(lista.pageCount, 3);
  const plain = await checkLayout(10, "grade", { cover: false, toc: false });
  assert.equal(plain.frontPages, 0);
  assert.equal(plain.pageCount, 2);
});

test("layout com 60 produtos: grade e lista sem cortar cards e com sumário correto", async () => {
  const grade = await checkLayout(60, "grade");
  assert.equal(grade.pageCount, 9);
  const lista = await checkLayout(60, "lista");
  assert.ok(lista.pageCount < grade.pageCount, "lista compacta usa menos páginas");
  assert.equal(lista.pageCount, 7);
});

test("layout: muitas categorias quebram o sumário em mais de uma página; catálogo vazio não quebra", async () => {
  const products = Array.from({ length: 45 }, (_, i) => ({ id: i + 1, name: `Item ${i}`, category: `Categoria ${String(i).padStart(2, "0")}`, priceCents: null }));
  const result = await buildCatalogPdf({ products, options: { priceMode: "nenhum", layout: "lista" } });
  assert.equal(result.frontPages, 3); // capa + 2 páginas de sumário
  assert.equal(catalogPreview(products.map((p) => ({ category: p.category, stock: 1 })), { layout: "lista" }).pages, result.pageCount);
  assert.equal(result.categoryPages[0].page, 4);
  assert.ok(result.categoryPages.every((c, i, list) => i === 0 || c.page >= list[i - 1].page));

  const empty = await buildCatalogPdf({ products: [], options: {} });
  assert.equal(empty.pageCount, 2); // capa + página com aviso
});
