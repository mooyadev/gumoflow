// Catálogo de produtos em PDF (v1.17.0): opções, seleção de produtos, preço e avisos.
//
// Funções puras + carregadores com `db` injetado (testáveis com SQLite real).
// Toda consulta filtra por `company_id`. O custo do produto nunca entra no catálogo.

import { brl } from "./format.js";
import { loadClientPricing, resolveUnitPrice } from "./pricing.js";

export const PRICE_MODES = Object.freeze({
  padrao: "Preço padrão do catálogo",
  cliente: "Preço personalizado de um cliente",
  nenhum: "Sem preço (somente consulta)",
});
export const LAYOUTS = Object.freeze({ grade: "Grade (2 colunas)", lista: "Lista compacta" });

/** Acima disto o PDF tende a ficar pesado para anexo no WhatsApp. */
export const LARGE_CATALOG = 80;
export const MAX_CATALOG_ITEMS = 600;
export const MAX_CATEGORIES = 60;
export const CATALOG_LINK_TTL_DAYS = 30;

// Medidas do layout (pontos A4) — compartilhadas com lib/catalog-pdf-layout.js para
// que a prévia da tela conte as mesmas páginas que o PDF vai ter.
export const CATALOG_METRICS = Object.freeze({
  pageHeight: 841.89,
  contentTop: 68, // faixa + cabeçalho da página
  bottom: 841.89 - 50,
  categoryH: 30,
  categoryGap: 8,
  grid: Object.freeze({ gap: 14, cardH: 116, rowGap: 12, photo: 92, pad: 10 }),
  list: Object.freeze({ rowH: 50, thumb: 38, gap: 6 }),
  tocRow: 22,
});

/** Páginas de conteúdo, simulando o layout (título de categoria junto do 1º bloco). */
export function estimateContentPages(groupSizes = [], layout = "grade") {
  if (groupSizes.length === 0) return 1;
  const m = CATALOG_METRICS;
  const block = layout === "lista" ? m.list.rowH : m.grid.cardH;
  const step = layout === "lista" ? m.list.rowH + m.list.gap : m.grid.cardH + m.grid.rowGap;
  let pages = 1;
  let top = m.contentTop;
  const ensure = (height) => {
    if (top + height > m.bottom) {
      pages += 1;
      top = m.contentTop;
    }
  };
  for (const size of groupSizes) {
    ensure(m.categoryH + block);
    top += m.categoryH;
    const rows = layout === "lista" ? size : Math.ceil(size / 2);
    for (let r = 0; r < rows; r += 1) {
      ensure(block);
      top += step;
    }
    top += m.categoryGap;
  }
  return pages;
}

/** Páginas do sumário (1ª página tem título; as seguintes, só a lista). */
export function estimateTocPages(categoryCount) {
  if (categoryCount <= 0) return 0;
  const m = CATALOG_METRICS;
  const first = Math.floor((m.bottom - 120) / m.tocRow);
  const next = Math.floor((m.bottom - 34 - 40) / m.tocRow);
  return 1 + Math.max(0, Math.ceil((categoryCount - first) / next));
}

/**
 * Lê as opções (query string, FormData ou objeto JSON) e devolve um objeto limpo.
 * Categoria vazia = todas. Modo cliente sem cliente válido volta erro.
 * → { ok: true, options } | { ok: false, error }
 */
export function normalizeCatalogOptions(input = {}) {
  const get = (key) => {
    if (typeof input?.getAll === "function") return input.get(key);
    return input?.[key];
  };
  const getAll = (key) => {
    if (typeof input?.getAll === "function") return input.getAll(key);
    const value = input?.[key];
    return Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  };
  const flag = (value, fallback) => {
    if (value === undefined || value === null || value === "") return fallback;
    return value === true || value === "1" || value === 1 || value === "true";
  };

  const seen = new Set();
  const categories = [];
  for (const raw of getAll("cat").flatMap((v) => (Array.isArray(v) ? v : [v]))) {
    const name = String(raw ?? "").trim().slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    categories.push(name);
    if (categories.length >= MAX_CATEGORIES) break;
  }

  const priceMode = Object.hasOwn(PRICE_MODES, String(get("preco") ?? "")) ? String(get("preco")) : "padrao";
  const layout = Object.hasOwn(LAYOUTS, String(get("layout") ?? "")) ? String(get("layout")) : "grade";
  const clientId = Number(get("cliente"));
  if (priceMode === "cliente" && !(Number.isInteger(clientId) && clientId > 0)) {
    return { ok: false, error: "Escolha o cliente da tabela de preço." };
  }

  return {
    ok: true,
    options: {
      categories,
      inStockOnly: flag(get("estoque"), false),
      priceMode,
      clientId: priceMode === "cliente" ? clientId : null,
      cover: flag(get("capa"), true),
      toc: flag(get("sumario"), true),
      layout,
    },
  };
}

/** Opções → query string estável (para a URL do PDF e do link). */
export function catalogQuery(options) {
  const params = new URLSearchParams();
  for (const name of options.categories ?? []) params.append("cat", name);
  if (options.inStockOnly) params.set("estoque", "1");
  params.set("preco", options.priceMode ?? "padrao");
  if (options.priceMode === "cliente" && options.clientId) params.set("cliente", String(options.clientId));
  params.set("capa", options.cover === false ? "0" : "1");
  params.set("sumario", options.toc === false ? "0" : "1");
  params.set("layout", options.layout ?? "grade");
  return params.toString();
}

/**
 * Filtro em memória (prévia instantânea na tela e o mesmo critério do servidor).
 * `products`: [{ category, stock }]
 */
export function selectCatalogProducts(products = [], { categories = [], inStockOnly = false } = {}) {
  const wanted = new Set(categories.map((name) => String(name).trim().toLowerCase()));
  return products.filter((product) => {
    if (inStockOnly && !(Number(product.stock) > 0)) return false;
    if (wanted.size === 0) return true;
    return wanted.has(String(product.category || "Geral").trim().toLowerCase());
  });
}

/** Prévia: itens, categorias, páginas estimadas e aviso de catálogo grande. */
export function catalogPreview(products = [], options = {}) {
  const selected = selectCatalogProducts(products, options);
  const sizes = new Map();
  for (const p of selected) {
    const key = String(p.category || "Geral").trim().toLowerCase();
    sizes.set(key, (sizes.get(key) ?? 0) + 1);
  }
  const layout = options.layout === "lista" ? "lista" : "grade";
  // Mesma ordem do PDF (categorias em ordem alfabética pt-BR).
  const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });
  const groupSizes = [...sizes.entries()].sort((a, b) => collator.compare(a[0], b[0])).map(([, n]) => n);
  const contentPages = selected.length ? estimateContentPages(groupSizes, layout) : 0;
  const frontPages = (options.cover === false ? 0 : 1) + (options.toc === false ? 0 : estimateTocPages(sizes.size));
  return {
    count: selected.length,
    categories: sizes.size,
    pages: selected.length ? contentPages + frontPages : 0,
    large: selected.length > LARGE_CATALOG,
    tooLarge: selected.length > MAX_CATALOG_ITEMS,
  };
}

/** "Unidade: un · Caixa c/ 12 un · Pedido mín. 24 un" */
export function packagingLine(product) {
  const unit = String(product.unit || "un").trim() || "un";
  const parts = [`Unidade: ${unit}`];
  const pack = Number(product.pack_multiple) || 1;
  const min = Number(product.min_qty) || 1;
  if (pack > 1) parts.push(`Caixa c/ ${pack} ${unit}`);
  if (min > 1) parts.push(`Pedido mín. ${min} ${unit}`);
  return parts.join(" · ");
}

/**
 * Preço de cada produto conforme o modo:
 * - padrao: preço do catálogo;
 * - cliente: engine oficial (lib/pricing.js — regra do produto → desconto padrão → catálogo);
 * - nenhum: sem preço ("Sob consulta").
 * Retorna novos objetos com `priceCents` (ou null) e `listPriceCents` (riscado quando menor).
 */
export function priceCatalogProducts(products = [], { priceMode = "padrao", pricing = null } = {}) {
  return products.map((product) => {
    const base = Math.max(0, Math.round(Number(product.price_cents) || 0));
    if (priceMode === "nenhum") return { ...product, priceCents: null, listPriceCents: null, priceSource: null };
    if (priceMode !== "cliente" || !pricing) {
      return { ...product, priceCents: base, listPriceCents: null, priceSource: "catalog" };
    }
    const resolved = resolveUnitPrice({
      basePriceCents: base,
      rule: pricing.rules?.[Number(product.id)] ?? null,
      clientDefaultDiscountPct: pricing.defaultDiscountPct ?? 0,
    });
    return {
      ...product,
      priceCents: resolved.priceCents,
      listPriceCents: resolved.priceCents < base ? base : null,
      priceSource: resolved.source,
    };
  });
}

/**
 * Carrega os produtos ativos da empresa (ordem: categoria, nome) e aplica filtros e preço.
 * → { ok: true, products, client } | { ok: false, error }
 */
export async function loadCatalogProducts(db, { companyId, options }) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, p.code, p.sku, p.marca, p.category, p.unit, p.price_cents, p.stock,
              p.min_qty, p.pack_multiple, p.image_url,
              CASE WHEN pi.product_id IS NOT NULL THEN 1 ELSE 0 END AS has_image
         FROM products p
         LEFT JOIN product_images pi ON pi.product_id = p.id
        WHERE p.company_id = ? AND p.active = 1
        ORDER BY p.id`,
    )
    .bind(companyId)
    .all();
  // Ordem alfabética em pt-BR (com acentos): categoria, depois nome.
  const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });
  const rows = (results ?? [])
    .map((row) => ({ ...row, category: String(row.category || "").trim() || "Geral" }))
    .sort((a, b) => collator.compare(a.category, b.category) || collator.compare(a.name, b.name));
  const selected = selectCatalogProducts(rows, options);

  let pricing = null;
  let client = null;
  if (options.priceMode === "cliente") {
    pricing = await loadClientPricing(db, companyId, options.clientId);
    if (!pricing) return { ok: false, error: "Cliente não encontrado nesta empresa." };
    client = await db
      .prepare("SELECT id, name, phone FROM clients WHERE id = ? AND company_id = ?")
      .bind(options.clientId, companyId)
      .first();
  }
  return { ok: true, products: priceCatalogProducts(selected, { priceMode: options.priceMode, pricing }), client };
}

/** Agrupa por categoria mantendo a ordem. → [{ name, products }] */
export function groupByCategory(products = []) {
  const groups = [];
  const index = new Map();
  for (const product of products) {
    const name = String(product.category || "Geral").trim() || "Geral";
    const key = name.toLowerCase();
    if (!index.has(key)) {
      index.set(key, groups.length);
      groups.push({ name, products: [] });
    }
    groups[index.get(key)].products.push(product);
  }
  return groups;
}

export function catalogFileName(companyName, today = new Date().toISOString().slice(0, 10)) {
  const slug = String(companyName || "empresa")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `catalogo-${slug || "empresa"}-${today}.pdf`;
}

/** Mensagem do WhatsApp (com o link leve, quando houver). */
export function catalogShareMessage({ companyName, count, clientName = "", priceMode = "padrao", url = "" }) {
  const name = String(companyName || "").trim();
  const lines = [
    clientName ? `Olá, ${String(clientName).trim()}! Tudo bem?` : "Olá! Tudo bem?",
    `Segue o catálogo de produtos${name ? ` da ${name}` : ""} (${count} ${count === 1 ? "item" : "itens"})${
      priceMode === "cliente" ? " com a sua tabela de preços" : priceMode === "nenhum" ? " para consulta" : ""
    }.`,
  ];
  if (url) lines.push("", `Abrir o catálogo em PDF: ${url}`);
  lines.push("", "Qualquer dúvida ou pedido, é só chamar por aqui.");
  return lines.join("\n");
}

export function priceLabel(product) {
  return product.priceCents === null || product.priceCents === undefined ? "Sob consulta" : brl(product.priceCents);
}

// ---------------------------------------------------------------------------
// Link leve (PDF gerado na hora pelo token, sem anexo)
// ---------------------------------------------------------------------------

export function newCatalogToken() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function normalizeCatalogToken(value) {
  const token = String(value ?? "").trim().toLowerCase();
  return /^[a-f0-9]{32}$/.test(token) ? token : "";
}

/** Cria o link leve (opções validadas e cliente da empresa). → { ok, token } | { ok: false, error } */
export async function createCatalogLink(db, { companyId, userId = null, options, token = newCatalogToken() }) {
  if (options.priceMode === "cliente") {
    const client = await db
      .prepare("SELECT id FROM clients WHERE id = ? AND company_id = ?")
      .bind(options.clientId, companyId)
      .first();
    if (!client) return { ok: false, error: "Cliente não encontrado nesta empresa." };
  }
  await db
    .prepare(
      `INSERT INTO catalogo_links (token, company_id, options, created_by, expires_at)
       VALUES (?, ?, ?, ?, datetime('now', ?))`,
    )
    .bind(token, companyId, JSON.stringify(options), userId, `+${CATALOG_LINK_TTL_DAYS} days`)
    .run();
  return { ok: true, token };
}

/** Link válido (não expirado, empresa não arquivada). → { companyId, options } | null */
export async function findCatalogLink(db, rawToken) {
  const token = normalizeCatalogToken(rawToken);
  if (!token) return null;
  const row = await db
    .prepare(
      `SELECT l.company_id, l.options
         FROM catalogo_links l
         JOIN companies co ON co.id = l.company_id
        WHERE l.token = ? AND l.expires_at > datetime('now') AND co.archived_at IS NULL`,
    )
    .bind(token)
    .first();
  if (!row) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(row.options);
  } catch {
    return null;
  }
  const checked = normalizeCatalogOptions({
    cat: parsed?.categories ?? [],
    estoque: parsed?.inStockOnly ? "1" : "0",
    preco: parsed?.priceMode,
    cliente: parsed?.clientId,
    capa: parsed?.cover === false ? "0" : "1",
    sumario: parsed?.toc === false ? "0" : "1",
    layout: parsed?.layout,
  });
  return checked.ok ? { companyId: Number(row.company_id), options: checked.options } : null;
}
