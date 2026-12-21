// Tabela de preço por cliente (B2B) — regra de precedência e acesso ao D1.
//
// Precedência ao montar um item de orçamento/pedido (cliente + produto):
//   0º Edição pontual na linha do pedido (só quem pode mexer em preço): "Editado no pedido".
//   1º Regra do produto para aquele cliente (cliente_produto_precos):
//        fixed        → preço fixo em centavos ("Preço fixo");
//        discount_pct → % sobre o preço do catálogo ("Desc. cliente").
//   2º default_discount_pct do cliente sobre o preço do catálogo ("Desc. cliente").
//   3º Preço do catálogo ("Catálogo").
//
// Preço por volume (v1.13.0, produto_faixas_preco): a faixa de atacado alcançada pela
// quantidade concorre com os níveis 1º–3º e vence só quando é MAIS VANTAJOSA para o
// cliente ("Atacado"); o resultado informa o preço que ela superou e a economia.
//
// A edição pontual vale só para aquela linha: não muda o catálogo nem a regra salva.
// Tudo recebe `db` injetado (D1 ou adaptador node:sqlite nos testes) e filtra por company_id.

export const PRICE_SOURCES = Object.freeze({
  CATALOG: "catalog",
  CLIENT_DEFAULT: "client_default",
  RULE_FIXED: "rule_fixed",
  RULE_DISCOUNT: "rule_discount",
  MANUAL: "manual",
  VOLUME: "volume",
});

export const PRICE_SOURCE_LABELS = Object.freeze({
  catalog: "Catálogo",
  client_default: "Desc. cliente",
  rule_fixed: "Preço fixo",
  rule_discount: "Desc. cliente",
  manual: "Editado no pedido",
  volume: "Atacado",
});

export const PRICING_MODES = Object.freeze(["fixed", "discount_pct"]);
export const MAX_PRICE_CENTS = 100_000_000_00; // R$ 100 milhões por unidade

export function priceSourceLabel(source) {
  return PRICE_SOURCE_LABELS[source] ?? PRICE_SOURCE_LABELS.catalog;
}

/** Percentual válido entre 0 e 100 com até 2 casas, ou null. */
export function normalizePct(value) {
  if (value === null || value === undefined || value === "") return null;
  const raw = typeof value === "number" ? value : Number(String(value).trim().replace(",", "."));
  if (!Number.isFinite(raw) || raw < 0 || raw > 100) return null;
  return Math.round(raw * 100) / 100;
}

/** Centavos inteiros válidos (0 até MAX_PRICE_CENTS), ou null. */
export function normalizeCents(value) {
  const cents = Number(value);
  if (!Number.isInteger(cents) || cents < 0 || cents > MAX_PRICE_CENTS) return null;
  return cents;
}

/** "1.234,56" | "1234.56" | "R$ 10" → centavos. Vazio ou inválido → null. */
export function parseMoneyToCents(input) {
  const raw = String(input ?? "")
    .trim()
    .replace(/[^\d.,-]/g, "");
  if (!raw || raw.includes("-")) return null;
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return normalizeCents(Math.round(value * 100));
}

export function applyDiscount(baseCents, pct) {
  const base = Math.max(0, Number(baseCents) || 0);
  const discount = normalizePct(pct) ?? 0;
  return Math.max(0, Math.round(base * (1 - discount / 100)));
}

/** Desconto efetivo (0–100, 2 casas) de um preço sobre a base. Base 0 → 0. */
export function effectiveDiscountPct(baseCents, priceCents) {
  const base = Number(baseCents) || 0;
  if (base <= 0) return 0;
  const pct = ((base - Number(priceCents || 0)) / base) * 100;
  return Math.round(pct * 100) / 100;
}

function validRule(rule) {
  if (!rule) return null;
  if (rule.pricing_mode === "fixed") {
    const cents = normalizeCents(Number(rule.fixed_price_cents));
    return cents === null ? null : { mode: "fixed", cents };
  }
  if (rule.pricing_mode === "discount_pct") {
    const pct = normalizePct(rule.discount_pct);
    return pct === null ? null : { mode: "discount_pct", pct };
  }
  return null;
}

/**
 * Normaliza a edição pontual enviada pela tela:
 *   { mode: "price", priceCents } | { mode: "discount_pct", pct }.
 * Qualquer coisa inválida vira null (a linha volta para a regra automática).
 */
export function normalizeOverride(override) {
  if (!override || typeof override !== "object") return null;
  if (override.mode === "price") {
    const cents = normalizeCents(Number(override.priceCents));
    return cents === null ? null : { mode: "price", priceCents: cents };
  }
  if (override.mode === "discount_pct") {
    const pct = normalizePct(override.pct);
    return pct === null ? null : { mode: "discount_pct", pct };
  }
  return null;
}

/**
 * Resolve o preço unitário de um item seguindo a precedência oficial.
 * Retorna { priceCents, source, basePriceCents, discountPct }.
 */
export function resolveUnitPrice({
  basePriceCents,
  rule = null,
  clientDefaultDiscountPct = 0,
  override = null,
  tiers = [],
  quantity = 1,
}) {
  const standard = resolveStandardPrice({ basePriceCents, rule, clientDefaultDiscountPct, override });
  if (standard.source === PRICE_SOURCES.MANUAL) return standard;

  // Faixa de volume só entra se o preço dela for menor que o da regra 1º–3º.
  const tier = tierForQuantity(tiers, quantity);
  if (!tier || tier.unit_price_cents >= standard.priceCents) return standard;
  return {
    priceCents: tier.unit_price_cents,
    source: PRICE_SOURCES.VOLUME,
    basePriceCents: standard.basePriceCents,
    discountPct: effectiveDiscountPct(standard.basePriceCents, tier.unit_price_cents),
    tierMinQty: tier.min_qty,
    // Preço que a faixa superou (catálogo, desconto do cliente ou regra específica).
    beatenSource: standard.source,
    beatenPriceCents: standard.priceCents,
  };
}

function resolveStandardPrice({ basePriceCents, rule, clientDefaultDiscountPct, override }) {
  const base = Math.max(0, Math.round(Number(basePriceCents) || 0));

  const manual = normalizeOverride(override);
  if (manual) {
    const priceCents = manual.mode === "price" ? manual.priceCents : applyDiscount(base, manual.pct);
    return {
      priceCents,
      source: PRICE_SOURCES.MANUAL,
      basePriceCents: base,
      discountPct: manual.mode === "discount_pct" ? manual.pct : effectiveDiscountPct(base, priceCents),
    };
  }

  const specific = validRule(rule);
  if (specific?.mode === "fixed") {
    return {
      priceCents: specific.cents,
      source: PRICE_SOURCES.RULE_FIXED,
      basePriceCents: base,
      discountPct: effectiveDiscountPct(base, specific.cents),
    };
  }
  if (specific?.mode === "discount_pct") {
    return {
      priceCents: applyDiscount(base, specific.pct),
      source: PRICE_SOURCES.RULE_DISCOUNT,
      basePriceCents: base,
      discountPct: specific.pct,
    };
  }

  const clientPct = normalizePct(clientDefaultDiscountPct) ?? 0;
  if (clientPct > 0) {
    return {
      priceCents: applyDiscount(base, clientPct),
      source: PRICE_SOURCES.CLIENT_DEFAULT,
      basePriceCents: base,
      discountPct: clientPct,
    };
  }

  return { priceCents: base, source: PRICE_SOURCES.CATALOG, basePriceCents: base, discountPct: 0 };
}

// ---------------------------------------------------------------------------
// Atacado (faixas por quantidade) e embalagem (múltiplo / pedido mínimo)
// ---------------------------------------------------------------------------

export const MAX_TIERS = 10;
export const MAX_PACK_QTY = 100_000;

/** Faixas válidas (min_qty ≥ 2, preço em centavos), sem repetição, ordenadas por min_qty. */
export function normalizeTiers(tiers) {
  const byQty = new Map();
  for (const raw of Array.isArray(tiers) ? tiers : []) {
    const minQty = Number(raw?.min_qty);
    const cents = normalizeCents(Number(raw?.unit_price_cents));
    if (!Number.isInteger(minQty) || minQty < 2 || minQty > MAX_PACK_QTY || cents === null) continue;
    byQty.set(minQty, { min_qty: minQty, unit_price_cents: cents });
  }
  return [...byQty.values()].sort((a, b) => a.min_qty - b.min_qty);
}

/**
 * Faixa alcançada pela quantidade: entre as faixas com min_qty ≤ quantidade, a de
 * menor preço (robusto mesmo se alguém cadastrar uma faixa maior mais cara).
 */
export function tierForQuantity(tiers, quantity) {
  const qty = Number(quantity) || 0;
  let best = null;
  for (const tier of normalizeTiers(tiers)) {
    if (tier.min_qty > qty) continue;
    if (!best || tier.unit_price_cents < best.unit_price_cents) best = tier;
  }
  return best;
}

/**
 * Próximo degrau que baixa o preço atual: { addQty, minQty, priceCents } ou null.
 * Ex.: quantidade 10, faixa 12 → R$ 1,65 → "Leve +2 un para R$ 1,65/un".
 */
export function nextTierHint(tiers, quantity, currentPriceCents) {
  const qty = Number(quantity) || 0;
  const current = Number(currentPriceCents);
  for (const tier of normalizeTiers(tiers)) {
    if (tier.min_qty <= qty) continue;
    if (Number.isFinite(current) && tier.unit_price_cents >= current) continue;
    return { addQty: tier.min_qty - qty, minQty: tier.min_qty, priceCents: tier.unit_price_cents };
  }
  return null;
}

/** Inteiro ≥ 1 (padrão 1) para min_qty e pack_multiple. */
export function normalizePackNumber(value) {
  const n = Number(String(value ?? "").trim() || 1);
  if (!Number.isInteger(n) || n < 1) return 1;
  return Math.min(n, MAX_PACK_QTY);
}

/** Menor quantidade ≥ `quantity` que respeita o pedido mínimo e o múltiplo da embalagem. */
export function suggestedQuantity(quantity, { minQty = 1, packMultiple = 1 } = {}) {
  const min = normalizePackNumber(minQty);
  const pack = normalizePackNumber(packMultiple);
  const wanted = Math.max(1, Math.floor(Number(quantity) || 1), min);
  return Math.ceil(wanted / pack) * pack;
}

/**
 * Confere a quantidade sem bloquear (Lei de Postel): o pedido segue com o que foi
 * digitado; a tela oferece o ajuste em 1 clique.
 * → { ok, belowMin, offPack, suggestedQty, minQty, packMultiple }
 */
export function checkPackQuantity(quantity, { minQty = 1, packMultiple = 1 } = {}) {
  const qty = Math.floor(Number(quantity) || 0);
  const min = normalizePackNumber(minQty);
  const pack = normalizePackNumber(packMultiple);
  const belowMin = qty < min;
  const offPack = pack > 1 && qty % pack !== 0;
  return {
    ok: !belowMin && !offPack,
    belowMin,
    offPack,
    suggestedQty: suggestedQuantity(qty, { minQty: min, packMultiple: pack }),
    minQty: min,
    packMultiple: pack,
  };
}

/** Passo dos botões −/+ : anda de embalagem em embalagem, respeitando o mínimo. */
export function stepQuantity(quantity, direction, { minQty = 1, packMultiple = 1 } = {}) {
  const pack = normalizePackNumber(packMultiple);
  const floor = suggestedQuantity(1, { minQty, packMultiple: pack });
  const qty = Math.max(0, Math.floor(Number(quantity) || 0));
  if (direction > 0) return qty % pack === 0 ? qty + pack : Math.ceil(qty / pack) * pack;
  const down = qty % pack === 0 ? qty - pack : Math.floor(qty / pack) * pack;
  return Math.max(floor, down);
}

// ---------------------------------------------------------------------------
// Acesso ao banco (sempre com company_id)
// ---------------------------------------------------------------------------

/** Faixas de volume dos produtos da empresa → Map(produto_id → faixas ordenadas). */
export async function loadProductTiers(db, companyId, productIds = null) {
  const map = new Map();
  let rows = [];
  if (productIds === null) {
    const { results } = await db
      .prepare(
        "SELECT produto_id, min_qty, unit_price_cents FROM produto_faixas_preco WHERE company_id = ? ORDER BY produto_id, min_qty",
      )
      .bind(companyId)
      .all();
    rows = results ?? [];
  } else {
    const ids = [...new Set(productIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    for (let start = 0; start < ids.length; start += 90) {
      const chunk = ids.slice(start, start + 90);
      const { results } = await db
        .prepare(
          `SELECT produto_id, min_qty, unit_price_cents FROM produto_faixas_preco
            WHERE company_id = ? AND produto_id IN (${chunk.map(() => "?").join(", ")})
            ORDER BY produto_id, min_qty`,
        )
        .bind(companyId, ...chunk)
        .all();
      rows.push(...(results ?? []));
    }
  }
  for (const row of rows) {
    const id = Number(row.produto_id);
    if (!map.has(id)) map.set(id, []);
    map.get(id).push({ min_qty: Number(row.min_qty), unit_price_cents: Number(row.unit_price_cents) });
  }
  return map;
}

/**
 * Lê as faixas do formulário (tier_qty[] + tier_price[]). Linhas vazias são ignoradas.
 * → { ok, tiers } | { ok: false, code, error }
 */
export function parseTierRows(qtyValues = [], priceValues = []) {
  const tiers = [];
  const seen = new Set();
  const total = Math.max(qtyValues.length, priceValues.length);
  for (let index = 0; index < total; index += 1) {
    const rawQty = String(qtyValues[index] ?? "").trim();
    const rawPrice = String(priceValues[index] ?? "").trim();
    if (!rawQty && !rawPrice) continue;
    const minQty = Number(rawQty.replace(/\D/g, ""));
    const cents = parseMoneyToCents(rawPrice);
    if (!Number.isInteger(minQty) || minQty < 2 || minQty > MAX_PACK_QTY) {
      return { ok: false, code: "faixa-qtd", error: "Cada faixa precisa de uma quantidade mínima a partir de 2." };
    }
    if (cents === null) return { ok: false, code: "faixa-preco", error: "Informe o preço unitário de cada faixa." };
    if (seen.has(minQty)) return { ok: false, code: "faixa-repetida", error: "Duas faixas com a mesma quantidade." };
    seen.add(minQty);
    tiers.push({ min_qty: minQty, unit_price_cents: cents });
  }
  if (tiers.length > MAX_TIERS) return { ok: false, code: "faixa-limite", error: `Use até ${MAX_TIERS} faixas.` };
  return { ok: true, tiers: tiers.sort((a, b) => a.min_qty - b.min_qty) };
}

/** Instruções (para um db.batch) que trocam as faixas de um produto da empresa. */
export function replaceTierStatements(db, companyId, productIdSql, productIdParams, tiers) {
  return [
    db
      .prepare(`DELETE FROM produto_faixas_preco WHERE company_id = ? AND produto_id = (${productIdSql})`)
      .bind(companyId, ...productIdParams),
    ...normalizeTiers(tiers).map((tier) =>
      db
        .prepare(
          `INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents)
           VALUES (?, (${productIdSql}), ?, ?)`,
        )
        .bind(companyId, ...productIdParams, tier.min_qty, tier.unit_price_cents),
    ),
  ];
}

/**
 * Tabela de preço do cliente: desconto padrão + regras por produto.
 * Cliente de outra empresa (ou inexistente) → null.
 */
export async function loadClientPricing(db, companyId, clientId) {
  const id = Number(clientId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const client = await db
    .prepare("SELECT id, COALESCE(default_discount_pct, 0) AS default_discount_pct FROM clients WHERE id = ? AND company_id = ?")
    .bind(id, companyId)
    .first();
  if (!client) return null;

  const { results } = await db
    .prepare(
      `SELECT produto_id, pricing_mode, fixed_price_cents, discount_pct
         FROM cliente_produto_precos
        WHERE company_id = ? AND cliente_id = ?`,
    )
    .bind(companyId, id)
    .all();

  const rules = {};
  for (const row of results ?? []) {
    rules[Number(row.produto_id)] = {
      pricing_mode: row.pricing_mode,
      fixed_price_cents: row.fixed_price_cents === null ? null : Number(row.fixed_price_cents),
      discount_pct: row.discount_pct === null ? null : Number(row.discount_pct),
    };
  }
  return {
    clientId: id,
    defaultDiscountPct: normalizePct(client.default_discount_pct) ?? 0,
    rules,
  };
}

/** Lista as regras de um cliente com nome/código/preço base do produto. */
export async function listClientPriceRules(db, companyId, clientId) {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.produto_id, r.pricing_mode, r.fixed_price_cents, r.discount_pct, r.updated_at,
              p.name, p.code, p.unit, p.price_cents, p.active
         FROM cliente_produto_precos r
         JOIN products p ON p.id = r.produto_id AND p.company_id = r.company_id
        WHERE r.company_id = ? AND r.cliente_id = ?
        ORDER BY p.name`,
    )
    .bind(companyId, Number(clientId))
    .all();
  return results ?? [];
}

/**
 * Cria ou atualiza a regra (company_id, cliente_id, produto_id).
 * input: { clientId, productId, mode: "fixed"|"discount_pct", fixedPriceCents?, discountPct? }
 */
export async function saveClientPriceRule(db, companyId, input) {
  const clientId = Number(input?.clientId);
  const productId = Number(input?.productId);
  if (!Number.isInteger(clientId) || clientId <= 0) return { ok: false, code: "cliente", error: "Cliente inválido." };
  if (!Number.isInteger(productId) || productId <= 0) return { ok: false, code: "produto", error: "Escolha um produto." };

  const mode = input?.mode;
  if (!PRICING_MODES.includes(mode)) return { ok: false, code: "modo", error: "Escolha preço fixo ou desconto." };

  let fixed = null;
  let pct = null;
  if (mode === "fixed") {
    fixed = normalizeCents(Number(input?.fixedPriceCents));
    if (fixed === null) return { ok: false, code: "preco", error: "Informe um preço fixo válido." };
  } else {
    pct = normalizePct(input?.discountPct);
    if (pct === null || pct <= 0) return { ok: false, code: "desconto", error: "Informe um desconto entre 0,01% e 100%." };
  }

  const [client, product] = await Promise.all([
    db.prepare("SELECT id FROM clients WHERE id = ? AND company_id = ?").bind(clientId, companyId).first(),
    db.prepare("SELECT id FROM products WHERE id = ? AND company_id = ?").bind(productId, companyId).first(),
  ]);
  if (!client) return { ok: false, code: "cliente", error: "Cliente não encontrado." };
  if (!product) return { ok: false, code: "produto", error: "Produto não encontrado." };

  await db
    .prepare(
      `INSERT INTO cliente_produto_precos
         (company_id, cliente_id, produto_id, pricing_mode, fixed_price_cents, discount_pct, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (company_id, cliente_id, produto_id) DO UPDATE SET
         pricing_mode = excluded.pricing_mode,
         fixed_price_cents = excluded.fixed_price_cents,
         discount_pct = excluded.discount_pct,
         updated_at = excluded.updated_at`,
    )
    .bind(companyId, clientId, productId, mode, fixed, pct)
    .run();
  return { ok: true };
}

export async function deleteClientPriceRule(db, companyId, { clientId, productId }) {
  await db
    .prepare("DELETE FROM cliente_produto_precos WHERE company_id = ? AND cliente_id = ? AND produto_id = ?")
    .bind(companyId, Number(clientId), Number(productId))
    .run();
  return { ok: true };
}
