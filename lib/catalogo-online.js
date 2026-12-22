// Catálogo online público com carrinho → rascunho no Flow + WhatsApp (v1.18.0).
//
// Funções puras (sem import de next/headers, cookies, etc.) para poder ser usadas
// em Route Handlers e testadas com SQLite real (node:sqlite) nos testes.
//
// Isolamento multi-tenant: todas as queries filtram por company_id.
// Dinheiro: sempre em centavos (INTEGER) — nunca REAL, nunca float em banco.
// Preço: recalculado 100% no servidor em createCatalogoDraft. Nunca confiamos em
//   valores de preço enviados pelo browser.

import { normalizeTiers, resolveUnitPrice, PRICE_SOURCES } from "./pricing.js";
import { insertOrderWithNumber } from "./order-number.js";
import { normalizePaymentTerms } from "./payment-terms.js";

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

/** Remove tudo que não é dígito e verifica comprimento (10–13 dígitos). */
export function normalizeWhatsapp(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 13) return null;
  return digits;
}

/** Slug: minúsculas, apenas letras, dígitos e hífens, sem hífen no início/fim. */
export function normalizeSlug(value) {
  const raw = String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // remove acentos
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  if (raw.length < 3 || raw.length > 40) return null;
  return raw;
}

/** Gera um slug a partir do nome da empresa, sem acentos, em minúsculas. */
export function slugFromName(name) {
  return String(name ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "loja";
}

// ---------------------------------------------------------------------------
// Leitura pública
// ---------------------------------------------------------------------------

/**
 * Carrega a empresa pelo slug do catálogo público.
 * Retorna null se a empresa não existir, estiver arquivada ou com catálogo inativo.
 */
export async function loadCompanyBySlug(db, slug) {
  if (!slug || typeof slug !== "string") return null;
  const row = await db
    .prepare(
      `SELECT id, name, whatsapp, mime,
              CASE WHEN logo IS NULL THEN 0 ELSE 1 END AS has_logo,
              catalogo_ativo, catalogo_slug, catalogo_exibir_preco, catalogo_ocultar_sem_estoque
         FROM companies
        WHERE catalogo_slug = ? AND catalogo_ativo = 1 AND archived_at IS NULL`,
    )
    .bind(slug)
    .first();
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name || "",
    whatsapp: row.whatsapp || null,
    hasLogo: Boolean(row.has_logo),
    catalogoExibirPreco: Number(row.catalogo_exibir_preco) === 1,
    catalogoOcultarSemEstoque: Number(row.catalogo_ocultar_sem_estoque) === 1,
    slug: row.catalogo_slug,
  };
}

/**
 * Carrega os produtos públicos da empresa (ativos, respeitando ocultar_sem_estoque).
 * Nunca expõe cost_cents.
 * Retorna array de { id, name, code, category, unit, price_cents, stock, min_stock,
 *   min_qty, pack_multiple, descricao, tiers: [] }
 */
export async function loadPublicProducts(db, companyId, { ocultarSemEstoque = false } = {}) {
  const stockFilter = ocultarSemEstoque ? "AND p.stock > 0" : "";
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, p.code, p.category, p.unit, p.price_cents,
              p.stock, p.min_stock, p.min_qty, p.pack_multiple, p.descricao,
              (SELECT group_concat(f.min_qty || ':' || f.unit_price_cents)
                 FROM produto_faixas_preco f
                WHERE f.company_id = p.company_id AND f.produto_id = p.id) AS tiers_csv
         FROM products p
        WHERE p.company_id = ? AND p.active = 1 ${stockFilter}
        ORDER BY p.category, p.name`,
    )
    .bind(companyId)
    .all();

  return (results ?? []).map((row) => {
    const { tiers_csv: csv, ...product } = row;
    const tiers = normalizeTiers(
      String(csv ?? "")
        .split(",")
        .filter(Boolean)
        .map((pair) => {
          const [minQty, cents] = pair.split(":");
          return { min_qty: Number(minQty), unit_price_cents: Number(cents) };
        }),
    );
    return {
      id: Number(product.id),
      name: product.name || "",
      code: product.code || "",
      category: product.category || "Geral",
      unit: product.unit || "un",
      price_cents: Number(product.price_cents || 0),
      stock: Number(product.stock || 0),
      min_stock: Number(product.min_stock || 0),
      min_qty: Number(product.min_qty || 1),
      pack_multiple: Number(product.pack_multiple || 1),
      descricao: product.descricao || null,
      tiers,
    };
  });
}

// ---------------------------------------------------------------------------
// Gestão de slug
// ---------------------------------------------------------------------------

/**
 * Gera um slug único a partir do nome da empresa.
 * Se houver conflito, adiciona sufixo numérico até ser único (máx. 999 tentativas).
 * excludeCompanyId: ignora essa empresa na verificação de conflito (modo edição).
 */
export async function generateUniqueSlug(db, name, excludeCompanyId = null) {
  const base = slugFromName(name);
  let candidate = base;
  for (let attempt = 1; attempt <= 999; attempt += 1) {
    const row = excludeCompanyId
      ? await db
          .prepare("SELECT id FROM companies WHERE catalogo_slug = ? AND id <> ?")
          .bind(candidate, Number(excludeCompanyId))
          .first()
      : await db
          .prepare("SELECT id FROM companies WHERE catalogo_slug = ?")
          .bind(candidate)
          .first();
    if (!row) return candidate;
    candidate = `${base}-${attempt}`;
    // Garante que o sufixo não estoura o limite de 40 chars.
    if (candidate.length > 40) {
      candidate = `${base.slice(0, 36)}-${String(attempt).padStart(3, "0")}`;
    }
  }
  // Fallback com timestamp se não encontrar em 999 tentativas (improvável).
  return `${base.slice(0, 30)}-${Date.now() % 100000}`;
}

// ---------------------------------------------------------------------------
// Criação do rascunho (Server Route — não Server Action)
// ---------------------------------------------------------------------------

const MAX_CATALOG_ITEMS = 50;
const MAX_CATALOG_ITEM_QTY = 1_000_000;

/**
 * Cria o rascunho de orçamento originado pelo catálogo online.
 *
 * Recalcula 100% os preços no servidor usando lib/pricing.js (sem tabela de cliente —
 * o comprador anônimo recebe o preço do catálogo ou a faixa de atacado, o que for
 * mais vantajoso).
 *
 * Nunca confia em campos de preço enviados pelo browser.
 *
 * Retorna { ok: true, orderId, orderNumber } ou { ok: false, error }.
 */
export async function createCatalogoDraft(db, companyId, { nome, whatsapp, empresaCnpj, observacoes, items }) {
  // Validação de entrada.
  const nomeStr = String(nome ?? "").trim();
  if (!nomeStr || nomeStr.length > 80) {
    return { ok: false, error: "Informe seu nome (até 80 caracteres)." };
  }
  const whatsappNorm = normalizeWhatsapp(whatsapp);
  if (!whatsappNorm) {
    return { ok: false, error: "Informe um WhatsApp válido (10 a 13 dígitos)." };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "O carrinho está vazio." };
  }
  if (items.length > MAX_CATALOG_ITEMS) {
    return { ok: false, error: `O carrinho aceita até ${MAX_CATALOG_ITEMS} produtos.` };
  }

  const cnpj = empresaCnpj ? String(empresaCnpj).trim().replace(/\D/g, "").slice(0, 18) || null : null;
  const obs = observacoes ? String(observacoes).trim().slice(0, 500) || null : null;

  // Carrega produtos da empresa.
  const productIds = [...new Set(items.map((item) => Number(item?.productId)).filter((id) => Number.isInteger(id) && id > 0))];
  if (productIds.length === 0) {
    return { ok: false, error: "Nenhum produto válido no carrinho." };
  }

  const IN_CHUNK = 90;
  const productMap = new Map();
  for (let start = 0; start < productIds.length; start += IN_CHUNK) {
    const chunk = productIds.slice(start, start + IN_CHUNK);
    const marks = chunk.map(() => "?").join(", ");
    const { results } = await db
      .prepare(
        `SELECT p.id, p.name, p.unit, p.price_cents, p.active, p.company_id,
                (SELECT group_concat(f.min_qty || ':' || f.unit_price_cents)
                   FROM produto_faixas_preco f
                  WHERE f.company_id = p.company_id AND f.produto_id = p.id) AS tiers_csv
           FROM products p
          WHERE p.company_id = ? AND p.id IN (${marks})`,
      )
      .bind(companyId, ...chunk)
      .all();
    for (const row of results ?? []) {
      const { tiers_csv: csv, ...product } = row;
      product.tiers = normalizeTiers(
        String(csv ?? "")
          .split(",")
          .filter(Boolean)
          .map((pair) => {
            const [minQty, cents] = pair.split(":");
            return { min_qty: Number(minQty), unit_price_cents: Number(cents) };
          }),
      );
      productMap.set(Number(product.id), product);
    }
  }

  // Monta itens com preço resolvido no servidor.
  const resolvedItems = [];
  let totalCents = 0;
  for (const raw of items) {
    const productId = Number(raw?.productId);
    const quantity = Number(raw?.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_CATALOG_ITEM_QTY) {
      return { ok: false, error: "Quantidade inválida em um dos itens." };
    }
    const product = productMap.get(productId);
    if (!product) {
      return { ok: false, error: "Um dos produtos não está disponível nesta loja." };
    }
    if (Number(product.active) !== 1) {
      return { ok: false, error: "Um dos produtos não está disponível nesta loja." };
    }
    // Nunca usa preço do browser. Sem tabela de cliente (comprador anônimo).
    const resolved = resolveUnitPrice({
      basePriceCents: Number(product.price_cents),
      rule: null,
      clientDefaultDiscountPct: 0,
      override: null, // ignora qualquer preço do payload
      tiers: product.tiers ?? [],
      quantity,
    });
    totalCents += resolved.priceCents * quantity;
    resolvedItems.push({
      id: productId,
      name: product.name,
      unit: product.unit,
      price_cents: resolved.priceCents,
      list_price_cents: resolved.basePriceCents,
      discount_pct: resolved.discountPct,
      price_source: resolved.source,
      quantity,
    });
  }

  // Cria cliente anônimo temporário.
  await db
    .prepare(
      "INSERT INTO clients (company_id, name, phone, active) VALUES (?, ?, ?, 1)",
    )
    .bind(companyId, nomeStr, whatsappNorm)
    .run();
  const clientRow = await db
    .prepare("SELECT id FROM clients WHERE company_id = ? AND phone = ? AND name = ? ORDER BY id DESC LIMIT 1")
    .bind(companyId, whatsappNorm, nomeStr)
    .first();
  const clientId = Number(clientRow?.id ?? 0);
  if (!clientId) {
    return { ok: false, error: "Não foi possível registrar os dados do comprador." };
  }

  // Condição de pagamento padrão.
  const paymentTerms = normalizePaymentTerms("A_VISTA_PIX");

  try {
    const orderNumber = await insertOrderWithNumber(db, companyId, (number) => [
      db
        .prepare(
          `INSERT INTO orders (company_id, number, client_id, status, total_cents, valid_until, frete_cents, servicos_cents, observacoes, payment_terms, origin)
           VALUES (?, ?, ?, 'orcamento', ?, NULL, 0, 0, ?, ?, 'catalogo_online')`,
        )
        .bind(companyId, number, clientId, totalCents, obs, paymentTerms),
      ...resolvedItems.map((item) =>
        db
          .prepare(
            `INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents, price_source, list_price_cents, discount_pct)
             VALUES ((SELECT id FROM orders WHERE number = ? AND company_id = ?), ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            number,
            companyId,
            item.id,
            item.name,
            item.unit,
            item.quantity,
            item.price_cents,
            item.price_source,
            item.list_price_cents,
            item.discount_pct,
          ),
      ),
    ]);

    const saved = await db
      .prepare("SELECT id FROM orders WHERE number = ? AND company_id = ?")
      .bind(orderNumber, companyId)
      .first();
    const orderId = Number(saved?.id ?? 0);
    if (!orderId) {
      return { ok: false, error: "Não foi possível registrar o pedido." };
    }

    // Registra os dados do comprador em catalogo_pedidos.
    await db
      .prepare(
        "INSERT INTO catalogo_pedidos (company_id, order_id, nome, whatsapp, empresa_cnpj, observacoes) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(companyId, orderId, nomeStr, whatsappNorm, cnpj, obs)
      .run();

    return { ok: true, orderId, orderNumber };
  } catch (error) {
    return { ok: false, error: error?.message || "Não foi possível registrar o pedido." };
  }
}
