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
// A edição pontual vale só para aquela linha: não muda o catálogo nem a regra salva.
// Tudo recebe `db` injetado (D1 ou adaptador node:sqlite nos testes) e filtra por company_id.

export const PRICE_SOURCES = Object.freeze({
  CATALOG: "catalog",
  CLIENT_DEFAULT: "client_default",
  RULE_FIXED: "rule_fixed",
  RULE_DISCOUNT: "rule_discount",
  MANUAL: "manual",
});

export const PRICE_SOURCE_LABELS = Object.freeze({
  catalog: "Catálogo",
  client_default: "Desc. cliente",
  rule_fixed: "Preço fixo",
  rule_discount: "Desc. cliente",
  manual: "Editado no pedido",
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
export function resolveUnitPrice({ basePriceCents, rule = null, clientDefaultDiscountPct = 0, override = null }) {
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
// Acesso ao banco (sempre com company_id)
// ---------------------------------------------------------------------------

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
