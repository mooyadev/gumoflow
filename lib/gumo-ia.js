import { brl, formatDate, orderNumber } from "./format.js";
import { can, canSeeRevenue, resolveAccess } from "./permissions.js";
import { statusLabel } from "./status.js";

/**
 * Modelo padrão conforme guia /gemini-api-dev (Interactions API v1).
 * Permite override via env.GEMINI_MODEL.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
export const DEFAULT_MONTHLY_LIMIT = 200;
export const DEFAULT_RETRY_DELAY_MS = 1200;
export const GEMINI_INTERACTIONS_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1/interactions";
export const GEMINI_API_REVISION = "2026-05-20";

export const GUMO_IA_NOT_CONFIGURED_MESSAGE =
  "A chave **GEMINI_API_KEY** ainda não está configurada neste ambiente. Configure o secret no Cloudflare Workers (`npx wrangler secret put GEMINI_API_KEY`) para ativar a **Gumô IA** ao vivo.";

export const GUMO_IA_DISABLED_MESSAGE =
  "O Add-on **Gumô IA** está desabilitado para esta conta no momento (`GUMO_IA_ENABLED=false`).";

const SOLD_STATUSES_SQL = "('aprovado', 'separacao', 'enviado', 'entregue')";
const OPEN_STATUSES_SQL = "('orcamento', 'aprovado', 'separacao', 'enviado')";

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Lê o env do Cloudflare Workers de forma resiliente (Workers, Next.js e Node tests).
 */
export async function getCloudflareEnv() {
  try {
    const mod = await import("@opennextjs/cloudflare");
    if (typeof mod?.getCloudflareContext === "function") {
      const ctx = await mod.getCloudflareContext({ async: true });
      return ctx?.env || {};
    }
    return {};
  } catch {
    return {};
  }
}

function readEnv(envObj, fallbackEnv, key) {
  const primary = envObj?.[key];
  if (primary !== undefined && primary !== null && String(primary).trim().length > 0) {
    return String(primary).trim();
  }
  const secondary = fallbackEnv?.[key];
  if (secondary !== undefined && secondary !== null && String(secondary).trim().length > 0) {
    return String(secondary).trim();
  }
  return "";
}

function parseEnabledFlag(raw) {
  if (!raw) return true; // habilitado por padrão
  const normalized = String(raw).trim().toLowerCase();
  if (["false", "0", "no", "off", "disabled"].includes(normalized)) {
    return false;
  }
  return true;
}

function parseMonthlyLimit(raw) {
  const num = Math.floor(Number(raw));
  if (Number.isFinite(num) && num > 0) {
    return num;
  }
  return DEFAULT_MONTHLY_LIMIT;
}

/**
 * Resolve configuração da Gumô IA (Add-on flag, cota mensal, chave API e modelo).
 */
export async function resolveGumoIAConfig(envOverride = null) {
  const cfEnv = envOverride !== null ? envOverride : await getCloudflareEnv();
  const fallbackEnv = envOverride !== null ? {} : process.env || {};

  const apiKey = readEnv(cfEnv, fallbackEnv, "GEMINI_API_KEY");
  const model = readEnv(cfEnv, fallbackEnv, "GEMINI_MODEL") || DEFAULT_GEMINI_MODEL;
  const enabled = parseEnabledFlag(readEnv(cfEnv, fallbackEnv, "GUMO_IA_ENABLED"));
  const monthlyLimit = parseMonthlyLimit(readEnv(cfEnv, fallbackEnv, "GUMO_IA_MONTHLY_LIMIT"));

  return {
    configured: Boolean(apiKey),
    enabled,
    apiKey,
    model,
    monthlyLimit,
  };
}

/**
 * Retorna chave mensal YYYY-MM no fuso de São Paulo (fallback UTC).
 */
export function getCurrentMonthKey(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // fallback UTC
  }
  return date.toISOString().slice(0, 7);
}

export function normalizeAiEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

const aiTableReady = new WeakSet();

/**
 * Garante a tabela ai_usage_logs, a coluna company_id e os índices de forma
 * idempotente (zero PRAGMA: a coluna é detectada pelo SQL em sqlite_master).
 * Roda uma vez por binding do banco em cada isolate.
 */
export async function ensureAiUsageTable(db) {
  if (!db || typeof db.prepare !== "function") return;
  if (aiTableReady.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ai_usage_logs (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        month_key TEXT NOT NULL,
        model TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        company_id INTEGER
      )`,
    )
    .run();
  const table = await db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_usage_logs'")
    .first();
  if (table?.sql && !/\bcompany_id\b/i.test(String(table.sql))) {
    try {
      await db.prepare("ALTER TABLE ai_usage_logs ADD COLUMN company_id INTEGER").run();
    } catch (error) {
      if (!/duplicate column name/i.test(String(error))) throw error;
    }
  }
  await db
    .prepare(
      "CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_month ON ai_usage_logs(user_email, month_key)",
    )
    .run();
  await db
    .prepare(
      "CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_company_month ON ai_usage_logs(company_id, month_key)",
    )
    .run();
  aiTableReady.add(db);
}

/**
 * Mensagens do login no mês. O e-mail é gravado e consultado em minúsculas
 * (`user_email = ?`), o que usa o índice (user_email, month_key) — com
 * `LOWER(user_email)` o D1 lia a tabela inteira a cada mensagem.
 */
export async function countMonthlyAiUsage(db, userEmail, monthKey = getCurrentMonthKey()) {
  const email = normalizeAiEmail(userEmail);
  if (!db || !email) return 0;
  try {
    await ensureAiUsageTable(db);
    const row = await db
      .prepare("SELECT COUNT(*) AS total FROM ai_usage_logs WHERE user_email = ? AND month_key = ?")
      .bind(email, monthKey)
      .first();
    return Number(row?.total ?? 0);
  } catch {
    return 0;
  }
}

/** Mensagens de toda a empresa no mês (índice company_id, month_key). */
export async function countCompanyMonthlyAiUsage(db, companyId, monthKey = getCurrentMonthKey()) {
  const id = Number(companyId);
  if (!db || !Number.isInteger(id) || id <= 0) return 0;
  try {
    await ensureAiUsageTable(db);
    const row = await db
      .prepare("SELECT COUNT(*) AS total FROM ai_usage_logs WHERE company_id = ? AND month_key = ?")
      .bind(id, monthKey)
      .first();
    return Number(row?.total ?? 0);
  } catch {
    return 0;
  }
}

/**
 * Cota mensal da empresa definida no provisionamento (Gumô Núcleo), ou null
 * quando a empresa não tem limite próprio.
 */
export async function getCompanyAiMonthlyLimit(db, companyId) {
  const id = Number(companyId);
  if (!db || !Number.isInteger(id) || id <= 0) return null;
  try {
    const row = await db
      .prepare("SELECT ai_monthly_limit FROM companies WHERE id = ?")
      .bind(id)
      .first();
    const limit = Math.floor(Number(row?.ai_monthly_limit));
    return Number.isFinite(limit) && limit > 0 ? limit : null;
  } catch {
    return null;
  }
}

/**
 * Cota mensal efetiva da Gumô IA.
 *
 * - Com empresa (`companyId`): o limite é `companies.ai_monthly_limit` (definido
 *   no provisionamento pelo Gumô Núcleo) ou, sem ele, `GUMO_IA_MONTHLY_LIMIT`,
 *   e conta o uso de todos os logins da empresa (`scope: "company"`).
 * - Sem empresa: limite `GUMO_IA_MONTHLY_LIMIT` por login (`scope: "user"`).
 *
 * `userUsed` é sempre o uso do login no mês (controle por usuário preservado).
 */
export async function resolveAiQuota(
  db,
  { companyId = null, userEmail = "", monthKey = getCurrentMonthKey(), defaultLimit = DEFAULT_MONTHLY_LIMIT } = {},
) {
  const fallback = Math.max(1, Math.floor(Number(defaultLimit)) || DEFAULT_MONTHLY_LIMIT);
  const userUsed = db && userEmail ? await countMonthlyAiUsage(db, userEmail, monthKey) : 0;
  const id = Number(companyId);
  if (!db || !Number.isInteger(id) || id <= 0) {
    return { scope: "user", limit: fallback, used: userUsed, userUsed, companyLimitSource: null };
  }
  const own = await getCompanyAiMonthlyLimit(db, id);
  const used = await countCompanyMonthlyAiUsage(db, id, monthKey);
  return {
    scope: "company",
    limit: own ?? fallback,
    used,
    userUsed,
    companyLimitSource: own !== null ? "company" : "default",
  };
}

export async function recordAiUsage(
  db,
  {
    userEmail,
    companyId = null,
    monthKey = getCurrentMonthKey(),
    model = DEFAULT_GEMINI_MODEL,
    nowIso = new Date().toISOString(),
  },
) {
  const email = normalizeAiEmail(userEmail);
  if (!db || !email) return null;
  await ensureAiUsageTable(db);
  const id = `aiu-${globalThis.crypto.randomUUID()}`;
  const cleanCompanyId = Number.isInteger(Number(companyId)) && Number(companyId) > 0 ? Number(companyId) : null;
  await db
    .prepare(
      "INSERT INTO ai_usage_logs (id, user_email, month_key, model, created_at, company_id) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(id, email, monthKey, model, nowIso, cleanCompanyId)
    .run();
  return id;
}

async function safeQueryAll(db, sql, params = []) {
  if (!db || typeof db.prepare !== "function") return [];
  try {
    const stmt = params.length > 0 ? db.prepare(sql).bind(...params) : db.prepare(sql);
    const res = await stmt.all();
    return Array.isArray(res?.results) ? res.results : [];
  } catch {
    return [];
  }
}

async function safeQueryFirst(db, sql, params = []) {
  const rows = await safeQueryAll(db, sql, params);
  return rows[0] ?? null;
}

/**
 * Monta snapshot operacional read-only dos dados reais no D1 do Gumô Flow,
 * estritamente isolado por company_id da empresa ativa do usuário autenticado.
 */
export async function buildFlowSnapshot(
  db,
  { companyId, companyName = "", userRole = "vendedor", permissions = [], now = new Date() } = {},
) {
  // Sem Relatórios nem Financeiro, os totais de venda nem são consultados: o que não
  // está no contexto não vaza, seja qual for a pergunta.
  const access = resolveAccess({ role: userRole, permissions });
  const showRevenue = canSeeRevenue(access);
  const showCosts = can(access, "catalogo");
  const none = Promise.resolve([]);
  const monthKey = getCurrentMonthKey(now);
  const monthStartIso = `${monthKey}-01 00:00:00`;

  if (!db || !companyId) {
    return {
      companyId: companyId || null,
      companyName: companyName || "Minha empresa",
      monthKey,
      monthSalesCount: 0,
      monthRevenueCents: 0,
      last30dSalesCount: 0,
      last30dRevenueCents: 0,
      avgTicketCents: 0,
      conversionRatePct: 0,
      statusBreakdown: [],
      pendingOrders: [],
      recentQuotes: [],
      lowStockProducts: [],
      outOfStockCount: 0,
      topProducts: [],
      topClients: [],
      activeProductsCount: 0,
      activeClientsCount: 0,
      pixEnabled: false,
      showRevenue,
      showCosts,
    };
  }

  const [
    companyRow,
    monthSalesRow,
    last30dSalesRow,
    statusRows,
    pendingOrders,
    recentQuotes,
    lowStockProducts,
    topProducts,
    topClients,
    catalogCountsRow,
    clientsCountRow,
  ] = await Promise.all([
    safeQueryFirst(
      db,
      "SELECT name, pix_enabled, pix_name FROM companies WHERE id = ?",
      [companyId],
    ),
    showRevenue && safeQueryFirst(
      db,
      `SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS total
         FROM orders
        WHERE company_id = ? AND status IN ${SOLD_STATUSES_SQL} AND created_at >= ?`,
      [companyId, monthStartIso],
    ),
    showRevenue && safeQueryFirst(
      db,
      `SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS total
         FROM orders
        WHERE company_id = ? AND status IN ${SOLD_STATUSES_SQL} AND created_at >= datetime('now', '-30 days')`,
      [companyId],
    ),
    safeQueryAll(
      db,
      `SELECT status, COUNT(*) AS count${showRevenue ? ", COALESCE(SUM(total_cents), 0) AS total" : ""}
         FROM orders
        WHERE company_id = ? AND created_at >= datetime('now', '-30 days')
        GROUP BY status`,
      [companyId],
    ),
    safeQueryAll(
      db,
      `SELECT o.id, o.number, o.status, o.total_cents, o.created_at, o.client_approved_at,
              c.name AS client_name, c.phone AS client_phone
         FROM orders o
         JOIN clients c ON c.id = o.client_id
        WHERE o.company_id = ? AND o.status IN ${OPEN_STATUSES_SQL}
        ORDER BY o.created_at ASC
        LIMIT 12`,
      [companyId],
    ),
    safeQueryAll(
      db,
      `SELECT o.number, o.total_cents, o.created_at, c.name AS client_name, c.phone AS client_phone
         FROM orders o
         JOIN clients c ON c.id = o.client_id
        WHERE o.company_id = ? AND o.status = 'orcamento'
        ORDER BY o.created_at DESC
        LIMIT 6`,
      [companyId],
    ),
    safeQueryAll(
      db,
      `SELECT name, code, category, unit, stock, min_stock, price_cents
         FROM products
        WHERE company_id = ? AND active = 1 AND stock <= min_stock
        ORDER BY stock ASC, min_stock DESC
        LIMIT 12`,
      [companyId],
    ),
    !showRevenue ? none : safeQueryAll(
      db,
      `SELECT i.description, SUM(i.quantity) AS quantity,
              COALESCE(SUM(i.quantity * i.unit_price_cents), 0) AS total
         FROM order_items i
         JOIN orders o ON o.id = i.order_id
        WHERE o.company_id = ? AND o.status IN ${SOLD_STATUSES_SQL} AND o.created_at >= datetime('now', '-30 days')
        GROUP BY i.description
        ORDER BY total DESC
        LIMIT 5`,
      [companyId],
    ),
    !showRevenue ? none : safeQueryAll(
      db,
      `SELECT c.name, c.phone, COUNT(*) AS orders, COALESCE(SUM(o.total_cents), 0) AS total
         FROM orders o
         JOIN clients c ON c.id = o.client_id
        WHERE o.company_id = ? AND o.status IN ${SOLD_STATUSES_SQL} AND o.created_at >= datetime('now', '-30 days')
        GROUP BY c.id
        ORDER BY total DESC
        LIMIT 5`,
      [companyId],
    ),
    safeQueryFirst(
      db,
      "SELECT COUNT(*) AS total FROM products WHERE company_id = ? AND active = 1",
      [companyId],
    ),
    safeQueryFirst(
      db,
      "SELECT COUNT(*) AS total FROM clients WHERE company_id = ? AND active = 1",
      [companyId],
    ),
  ]);

  const monthSalesCount = Number(monthSalesRow?.orders ?? 0);
  const monthRevenueCents = Number(monthSalesRow?.total ?? 0);
  const last30dSalesCount = Number(last30dSalesRow?.orders ?? 0);
  const last30dRevenueCents = Number(last30dSalesRow?.total ?? 0);
  const avgTicketCents =
    last30dSalesCount > 0 ? Math.round(last30dRevenueCents / last30dSalesCount) : 0;

  const totalOrders30d = statusRows.reduce((sum, r) => sum + Number(r.count ?? 0), 0);
  const conversionRatePct =
    totalOrders30d > 0 ? Math.round((last30dSalesCount / totalOrders30d) * 100) : 0;

  const outOfStockCount = lowStockProducts.filter((p) => Number(p.stock ?? 0) <= 0).length;

  return {
    companyId,
    companyName: companyRow?.name || companyName || "Minha empresa",
    monthKey,
    monthSalesCount,
    monthRevenueCents,
    last30dSalesCount,
    last30dRevenueCents,
    avgTicketCents,
    conversionRatePct,
    statusBreakdown: statusRows,
    pendingOrders,
    recentQuotes,
    lowStockProducts,
    outOfStockCount,
    topProducts,
    topClients,
    activeProductsCount: Number(catalogCountsRow?.total ?? 0),
    activeClientsCount: Number(clientsCountRow?.total ?? 0),
    pixEnabled: Boolean(companyRow?.pix_enabled),
    showRevenue,
    showCosts,
  };
}

/**
 * Monta system_instruction claro e acionável em pt-BR para a Gumô IA no Gumô Flow.
 */
export function buildFlowSystemInstruction(
  snapshot,
  { userName = "", pathname = "/pedidos" } = {},
) {
  const s = snapshot || {};
  const lines = [
    "Você é a **Gumô IA**, co-piloto executivo integrado ao **Gumô Flow** (sistema de pedidos, orçamentos, estoque e cobrança Pix da Gumô Vibe Tech).",
    "Diretrizes de resposta:",
    "- Responda sempre em português do Brasil, de forma objetiva, prática e amigável para donos e vendedores de pequenas empresas.",
    "- Baseie análises estritamente nos dados reais da empresa abaixo (nunca invente valores, clientes ou pedidos).",
    "- Formate respostas usando Markdown limpo (títulos `###`, **negrito** para números/nomes importantes e listas curtas com `-`).",
    "- Quando pedirem mensagem de cobrança, confirmação ou follow-up para **WhatsApp**, entregue o texto pronto para copiar e colar (educado, direto, com número do pedido, valor e menção ao Pix quando habilitado).",
    s.showRevenue
      ? "- O usuário atual vê os números de venda da empresa: pode incluir análises de ticket médio, estoque crítico e prioridades financeiras."
      : "- O usuário atual não tem acesso a Relatórios nem ao Financeiro: não informe, some nem estime faturamento, ticket médio, conversão ou ranking de vendas da empresa. Se perguntarem, diga que o dono pode liberar esse acesso em Equipe.",
    ...(s.showCosts ? [] : ["- Não mencione custos internos nem margens de lucro."]),
    "",
    `Empresa ativa: **${s.companyName || "Minha empresa"}**${userName ? ` · Usuário: ${userName}` : ""} · Tela atual: ${pathname}`,
    "",
    `### Snapshot Real do Gumô Flow (Mês ${s.monthKey || "atual"} — somente leitura)`,
    ...(s.showRevenue
      ? [
          `- Vendas no mês atual (${s.monthKey || "atual"}): ${s.monthSalesCount ?? 0} pedido(s) confirmado(s), totalizando ${brl(s.monthRevenueCents ?? 0)}.`,
          `- Últimos 30 dias: ${s.last30dSalesCount ?? 0} vendas (${brl(s.last30dRevenueCents ?? 0)}), ticket médio ${brl(s.avgTicketCents ?? 0)}, conversão de orçamentos ${s.conversionRatePct ?? 0}%.`,
        ]
      : []),
    `- Base ativa: ${s.activeClientsCount ?? 0} clientes ativos · ${s.activeProductsCount ?? 0} produtos ativos · Cobrança Pix: ${s.pixEnabled ? "ATIVA" : "não configurada"}.`,
  ];

  if (Array.isArray(s.statusBreakdown) && s.statusBreakdown.length > 0) {
    const summary = s.statusBreakdown
      .map((row) => `${statusLabel(row.status)}: ${row.count}${s.showRevenue ? ` (${brl(row.total)})` : ""}`)
      .join(" | ");
    lines.push(`- Pedidos por status (30d): ${summary}`);
  }

  if (Array.isArray(s.pendingOrders) && s.pendingOrders.length > 0) {
    lines.push(
      `- Pedidos em aberto / pendentes (${s.pendingOrders.length}):`,
      ...s.pendingOrders.map(
        (o) =>
          `  • #${orderNumber(o.number)} | ${o.client_name}${o.client_phone ? ` (${o.client_phone})` : ""} | ${statusLabel(o.status)} | ${brl(o.total_cents)} | criado em ${formatDate(o.created_at) || o.created_at}${o.client_approved_at ? " [aprovado pelo cliente]" : ""}`,
      ),
    );
  } else {
    lines.push("- Pedidos em aberto / pendentes: nenhum no momento.");
  }

  if (Array.isArray(s.lowStockProducts) && s.lowStockProducts.length > 0) {
    lines.push(
      `- Alertas de estoque baixo/zerado (${s.lowStockProducts.length} itens, ${s.outOfStockCount ?? 0} zerados):`,
      ...s.lowStockProducts.map(
        (p) =>
          `  • [${Number(p.stock ?? 0) <= 0 ? "ZERADO" : "BAIXO"}] ${p.name} (cód. ${p.code}): estoque ${p.stock} ${p.unit || "un"} (mínimo ${p.min_stock}) · preço ${brl(p.price_cents)}`,
      ),
    );
  } else {
    lines.push("- Alertas de estoque: todos os produtos ativos estão acima do estoque mínimo.");
  }

  if (Array.isArray(s.topProducts) && s.topProducts.length > 0) {
    lines.push(
      "- Top produtos vendidos (30d):",
      ...s.topProducts.map(
        (p) => `  • ${p.description}: ${p.quantity} un. (${brl(p.total)})`,
      ),
    );
  }

  if (Array.isArray(s.topClients) && s.topClients.length > 0) {
    lines.push(
      "- Top clientes (30d):",
      ...s.topClients.map(
        (c) => `  • ${c.name}: ${c.orders} pedido(s) (${brl(c.total)})`,
      ),
    );
  }

  return lines.join("\n");
}

/**
 * Monta payload `input` no padrão oficial da Gemini Interactions API (`InteractionsInput`).
 */
export function buildInteractionInput(message, history = []) {
  const cleanMessage = String(message || "").trim().slice(0, 4000);
  const safeHistory = Array.isArray(history) ? history.slice(-14) : [];

  const steps = [];
  for (const item of safeHistory) {
    const text = String(item?.text ?? item?.content ?? "").trim().slice(0, 3000);
    if (!text) continue;
    const role = String(item?.role || "").toLowerCase();
    const stepType = role === "assistant" || role === "model" ? "model_output" : "user_input";
    steps.push({
      type: stepType,
      content: [{ type: "text", text }],
    });
  }

  if (steps.length === 0) {
    return cleanMessage;
  }

  steps.push({
    type: "user_input",
    content: [{ type: "text", text: cleanMessage }],
  });
  return steps;
}

/**
 * Extrai o texto final da resposta da Interactions API (`output_text` ou trailing `model_output`).
 */
export function extractInteractionText(interaction) {
  if (!interaction || typeof interaction !== "object") return "";

  if (typeof interaction.output_text === "string" && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  const chunks = [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step?.type === "model_output") {
      const parts = Array.isArray(step.content) ? step.content : [];
      const text = parts
        .filter((part) => part?.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("");
      if (text) chunks.unshift(text);
    } else if (chunks.length > 0) {
      break;
    }
  }

  return chunks.join("\n").trim();
}

/**
 * Executa chamada à Gemini Interactions API v1 com 1 retry automático em 503 ou 429 transitório.
 */
export async function callGeminiInteractionsWithRetry({
  apiKey,
  model,
  systemInstruction,
  input,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
}) {
  const maxAttempts = 2; // 1 tentativa inicial + 1 retry automático em 503/429
  let retried = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(GEMINI_INTERACTIONS_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
          "Api-Revision": GEMINI_API_REVISION,
        },
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(25000) : undefined,
        body: JSON.stringify({
          model,
          system_instruction: systemInstruction,
          input,
          store: false,
        }),
      });
    } catch (err) {
      if (attempt < maxAttempts) {
        retried = true;
        await sleepImpl(retryDelayMs);
        continue;
      }
      return {
        ok: false,
        status: 504,
        retried,
        error:
          err?.name === "TimeoutError"
            ? "A Gumô IA demorou mais do que o esperado para responder. Tente novamente em instantes."
            : "Não foi possível conectar ao serviço da Gumô IA agora. Tente novamente em instantes.",
      };
    }

    if (response.ok) {
      const data = await response.json();
      return { ok: true, status: response.status, data, retried };
    }

    const isTransient = response.status === 503 || response.status === 429;
    if (isTransient && attempt < maxAttempts) {
      retried = true;
      await sleepImpl(retryDelayMs);
      continue;
    }

    let apiMessage = "";
    try {
      const errBody = await response.json();
      apiMessage = errBody?.error?.message || errBody?.message || "";
    } catch {
      // ignora erro ao ler JSON
    }

    if (response.status === 503 || response.status === 429) {
      return {
        ok: false,
        status: response.status,
        retried,
        error:
          "A Gemini API está temporariamente sobrecarregada (tentei novamente automaticamente). Aguarde alguns segundos e envie sua pergunta de novo.",
      };
    }

    return {
      ok: false,
      status: 502,
      retried,
      error: apiMessage
        ? `Erro na Gemini API (HTTP ${response.status}): ${apiMessage}`
        : `Gemini API retornou HTTP ${response.status}. Verifique sua GEMINI_API_KEY e o modelo (${model}).`,
    };
  }

  return {
    ok: false,
    status: 502,
    retried,
    error: "Não foi possível obter resposta da Gumô IA agora.",
  };
}

/**
 * Orquestra uma interação completa da Gumô IA no Gumô Flow:
 * 1. Verifica flag Add-on (GUMO_IA_ENABLED)
 * 2. Verifica configuração (GEMINI_API_KEY)
 * 3. Verifica cota mensal em ai_usage_logs (429 amigável)
 * 4. Monta snapshot real da empresa ativa e chama Gemini Interactions API v1 (com retry em 503/429)
 * 5. Registra uso no D1 em caso de sucesso
 */
export async function runFlowGumoIAChat({
  message,
  history = [],
  db = null,
  companyId = null,
  companyName = "",
  userEmail = "",
  userName = "",
  userRole = "vendedor",
  permissions = [],
  pathname = "/pedidos",
  env = null,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  now = new Date(),
} = {}) {
  const config = await resolveGumoIAConfig(env);
  const monthKey = getCurrentMonthKey(now);
  const quota = await resolveAiQuota(db, {
    companyId,
    userEmail,
    monthKey,
    defaultLimit: config.monthlyLimit,
  });
  const usedThisMonth = quota.used;
  const monthlyLimit = quota.limit;
  const quotaScope = quota.scope;

  if (!config.enabled) {
    return {
      configured: config.configured,
      enabled: false,
      model: config.model,
      usedThisMonth,
      monthlyLimit,
      quotaScope,
      reply: "",
      error: GUMO_IA_DISABLED_MESSAGE,
      statusCode: 403,
    };
  }

  if (!config.configured) {
    return {
      configured: false,
      enabled: true,
      model: config.model,
      usedThisMonth,
      monthlyLimit,
      quotaScope,
      reply: GUMO_IA_NOT_CONFIGURED_MESSAGE,
      error: null,
      statusCode: 200,
    };
  }

  const cleanMessage = String(message || "").trim().slice(0, 4000);
  if (!cleanMessage) {
    return {
      configured: true,
      enabled: true,
      model: config.model,
      usedThisMonth,
      monthlyLimit,
      quotaScope,
      reply: "",
      error: "Escreva uma pergunta para a Gumô IA.",
      statusCode: 400,
    };
  }

  // Cota da empresa: soma de todos os logins da empresa no mês.
  if (quotaScope === "company" && quota.used >= monthlyLimit) {
    return {
      configured: true,
      enabled: true,
      model: config.model,
      usedThisMonth,
      monthlyLimit,
      quotaScope,
      companyUsedThisMonth: quota.used,
      companyMonthlyLimit: monthlyLimit,
      reply: "",
      error: `Sua empresa atingiu a cota mensal da Gumô IA (${quota.used}/${monthlyLimit} mensagens em ${monthKey}). A cota renova automaticamente no dia 1º do próximo mês.`,
      statusCode: 429,
    };
  }

  // Controle por login (ADR-004) com o mesmo teto: quem usa várias empresas
  // não passa da cota somando o uso em todas elas.
  if (quota.userUsed >= monthlyLimit) {
    return {
      configured: true,
      enabled: true,
      model: config.model,
      usedThisMonth,
      monthlyLimit,
      quotaScope,
      reply: "",
      error: `Você atingiu a cota mensal da Gumô IA (${quota.userUsed}/${monthlyLimit} mensagens em ${monthKey}). A cota renova automaticamente no dia 1º do próximo mês.`,
      statusCode: 429,
    };
  }

  const snapshot = await buildFlowSnapshot(db, {
    companyId,
    companyName,
    userRole,
    permissions,
    now,
  });
  const systemInstruction = buildFlowSystemInstruction(snapshot, { userName, pathname });
  const input = buildInteractionInput(cleanMessage, history);

  const apiRes = await callGeminiInteractionsWithRetry({
    apiKey: config.apiKey,
    model: config.model,
    systemInstruction,
    input,
    fetchImpl,
    sleepImpl,
    retryDelayMs,
  });

  if (!apiRes.ok) {
    return {
      configured: true,
      enabled: true,
      model: config.model,
      usedThisMonth,
      monthlyLimit,
      quotaScope,
      reply: "",
      error: apiRes.error,
      statusCode: apiRes.status || 502,
      retried: apiRes.retried,
    };
  }

  const reply =
    extractInteractionText(apiRes.data) ||
    "Não houve conteúdo textual retornado pela Gumô IA nesta tentativa. Tente reformular sua pergunta.";

  let nextUsed = usedThisMonth;
  if (db && userEmail) {
    await recordAiUsage(db, {
      userEmail,
      companyId,
      monthKey,
      model: config.model,
      nowIso: now.toISOString(),
    });
    nextUsed = usedThisMonth + 1;
  }

  return {
    configured: true,
    enabled: true,
    model: config.model,
    usedThisMonth: nextUsed,
    monthlyLimit,
    quotaScope,
    reply,
    error: null,
    statusCode: 200,
    retried: apiRes.retried,
  };
}
