import {
  DEFAULT_MONTHLY_LIMIT,
  ensureAiUsageTable,
  getCloudflareEnv,
  getCurrentMonthKey,
  resolveGumoIAConfig,
} from "./gumo-ia.js";

const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Comparação em tempo constante (edge-safe, sem depender de node:crypto).
 */
export function constantTimeEqual(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (!strA || !strB) return false;
  const maxLen = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const codeA = i < strA.length ? strA.charCodeAt(i) : 0;
    const codeB = i < strB.length ? strB.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

/**
 * Extrai o token Bearer do header Authorization.
 */
export function extractBearerToken(authHeader) {
  if (typeof authHeader !== "string") return "";
  const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

/**
 * Resolve NUCLEO_SYNC_TOKEN a partir do ambiente Cloudflare Workers (com fallback process.env).
 */
export async function resolveNucleoSyncToken(envOverride = null) {
  const cfEnv = envOverride !== null ? envOverride : await getCloudflareEnv();
  const fallbackEnv = envOverride !== null ? {} : process.env || {};
  const primary = cfEnv?.NUCLEO_SYNC_TOKEN;
  if (primary !== undefined && primary !== null && String(primary).trim().length > 0) {
    return String(primary).trim();
  }
  const secondary = fallbackEnv?.NUCLEO_SYNC_TOKEN;
  if (secondary !== undefined && secondary !== null && String(secondary).trim().length > 0) {
    return String(secondary).trim();
  }
  return "";
}

/**
 * Valida o header Authorization contra o token configurado (fail-closed se token ausente).
 */
export function isAuthorizedNucleoSync(authHeader, expectedToken) {
  const cleanExpected = String(expectedToken || "").trim();
  if (!cleanExpected) return false;
  const provided = extractBearerToken(authHeader);
  if (!provided) return false;
  return constantTimeEqual(provided, cleanExpected);
}

/**
 * Normaliza o parâmetro opcional ?month=YYYY-MM, caindo no mês atual (America/Sao_Paulo).
 */
export function resolveUsageMonthKey(rawMonth, now = new Date()) {
  const candidate = String(rawMonth || "").trim();
  if (MONTH_KEY_RE.test(candidate)) {
    return candidate;
  }
  return getCurrentMonthKey(now);
}

async function safeAll(db, sql, params) {
  try {
    const result = await db.prepare(sql).bind(...params).all();
    return Array.isArray(result?.results) ? result.results : [];
  } catch {
    return null;
  }
}

// Registros antigos (antes da v1.9.0) sem company_id: empresa própria do login
// ou a primeira em que ele é membro.
const LEGACY_COMPANY_ID = `COALESCE(
  (SELECT c.id FROM companies c WHERE c.user_id = u.id ORDER BY c.id ASC LIMIT 1),
  (SELECT cu.company_id FROM company_users cu WHERE cu.user_id = u.id ORDER BY cu.company_id ASC LIMIT 1)
)`;

/**
 * Agrega o consumo mensal de ai_usage_logs por empresa (D1, zero PRAGMA).
 *
 * - `company_id` é o id estável da empresa no Gumô Flow (o mesmo devolvido por
 *   POST /api/internal/provision-tenant), não o nome.
 * - `messages_limit` é a cota mensal da empresa (`limit_scope: "company"`, a mesma
 *   regra de lib/gumo-ia.js): `companies.ai_monthly_limit`, definida no
 *   provisionamento (`limit_source: "company"`), ou GUMO_IA_MONTHLY_LIMIT quando
 *   a empresa não tem cota própria (`limit_source: "default"`).
 * Nunca expõe conteúdo de conversa, e-mails ou credenciais.
 */
export async function aggregateMonthlyAiUsageByCompany(
  db,
  { monthKey = getCurrentMonthKey(), messagesLimit = DEFAULT_MONTHLY_LIMIT } = {},
) {
  const safeLimit =
    Number.isFinite(Number(messagesLimit)) && Number(messagesLimit) > 0
      ? Math.floor(Number(messagesLimit))
      : DEFAULT_MONTHLY_LIMIT;

  if (!db || typeof db.prepare !== "function") {
    return [];
  }

  await ensureAiUsageTable(db);

  const companyRows =
    (await safeAll(
      db,
      `SELECT l.company_id AS company_id,
              COALESCE(NULLIF(TRIM(c.name), ''), 'Empresa sem nome') AS company_name,
              c.ai_monthly_limit AS company_limit,
              COUNT(*) AS messages_used
         FROM ai_usage_logs l
         LEFT JOIN companies c ON c.id = l.company_id
        WHERE l.month_key = ? AND l.company_id IS NOT NULL
        GROUP BY l.company_id`,
      [monthKey],
    )) ??
    // Banco mínimo sem a coluna companies.ai_monthly_limit.
    (await safeAll(
      db,
      `SELECT l.company_id AS company_id,
              COALESCE(NULLIF(TRIM(c.name), ''), 'Empresa sem nome') AS company_name,
              NULL AS company_limit,
              COUNT(*) AS messages_used
         FROM ai_usage_logs l
         LEFT JOIN companies c ON c.id = l.company_id
        WHERE l.month_key = ? AND l.company_id IS NOT NULL
        GROUP BY l.company_id`,
      [monthKey],
    )) ??
    [];

  const legacyRows =
    (await safeAll(
      db,
      `SELECT ${LEGACY_COMPANY_ID} AS company_id,
              COALESCE(
                (SELECT NULLIF(TRIM(c.name), '') FROM companies c WHERE c.id = ${LEGACY_COMPANY_ID}),
                NULLIF(TRIM(u.name), ''),
                'Empresa sem nome'
              ) AS company_name,
              NULL AS company_limit,
              COUNT(*) AS messages_used
         FROM ai_usage_logs l
         LEFT JOIN users u ON LOWER(u.email) = LOWER(l.user_email)
        WHERE l.month_key = ? AND l.company_id IS NULL
        GROUP BY 1, 2`,
      [monthKey],
    )) ??
    [];

  // Consolida empresas com registros novos e antigos no mesmo mês.
  const byCompany = new Map();
  for (const row of [...companyRows, ...legacyRows]) {
    const rawId = row?.company_id;
    const companyId =
      rawId !== null && rawId !== undefined && Number.isFinite(Number(rawId)) ? Number(rawId) : null;
    const companyName = String(row?.company_name || "Empresa sem nome").trim() || "Empresa sem nome";
    const key = companyId !== null ? `id:${companyId}` : `name:${companyName.toLowerCase()}`;
    const used = Math.max(0, Number(row?.messages_used ?? 0));
    const ownLimit = Math.floor(Number(row?.company_limit));
    const hasOwnLimit = Number.isFinite(ownLimit) && ownLimit > 0;

    const existing = byCompany.get(key);
    if (existing) {
      existing.messages_used += used;
      if (hasOwnLimit) {
        existing.messages_limit = ownLimit;
        existing.limit_source = "company";
      }
    } else {
      byCompany.set(key, {
        company_id: companyId,
        company_name: companyName,
        month_key: monthKey,
        messages_used: used,
        messages_limit: hasOwnLimit ? ownLimit : safeLimit,
        limit_scope: "company",
        limit_source: hasOwnLimit ? "company" : "default",
      });
    }
  }

  return Array.from(byCompany.values()).sort((a, b) => {
    if (b.messages_used !== a.messages_used) return b.messages_used - a.messages_used;
    return a.company_name.localeCompare(b.company_name, "pt-BR");
  });
}

/**
 * Handler core testável para GET /api/internal/ai-usage.
 */
export async function handleInternalAiUsageRequest(
  request,
  { db = null, env = null, now = new Date() } = {},
) {
  const expectedToken = await resolveNucleoSyncToken(env);
  const authHeader = request?.headers?.get?.("authorization") || "";

  if (!isAuthorizedNucleoSync(authHeader, expectedToken)) {
    return {
      status: 401,
      body: { error: "Token de sincronização ausente ou inválido." },
    };
  }

  let requestedMonth = "";
  try {
    const url = new URL(request.url);
    requestedMonth = url.searchParams.get("month") || "";
  } catch {
    requestedMonth = "";
  }

  const monthKey = resolveUsageMonthKey(requestedMonth, now);
  const iaConfig = await resolveGumoIAConfig(env);
  const messagesLimit = iaConfig?.monthlyLimit || DEFAULT_MONTHLY_LIMIT;

  const companies = await aggregateMonthlyAiUsageByCompany(db, {
    monthKey,
    messagesLimit,
  });

  const totalMessagesUsed = companies.reduce((sum, item) => sum + item.messages_used, 0);

  return {
    status: 200,
    body: {
      product: "gumoflow",
      month_key: monthKey,
      messages_limit: messagesLimit,
      total_messages_used: totalMessagesUsed,
      companies,
      captured_at: (now instanceof Date ? now : new Date(now)).toISOString(),
    },
  };
}
