// Foto do produto com IA (v1.16.0): padronização em estúdio (fundo branco #FFFFFF 1:1)
// e leitura da embalagem (nome, descrição, marca, unidade e características).
//
// Funções puras + chamadas à Gemini (generateContent) com `fetchImpl`/`sleepImpl`
// injetáveis para teste. Cada chamada bem-sucedida conta 1 uso na cota mensal da
// empresa ativa (`companies.ai_monthly_limit`, via lib/gumo-ia.js).

import {
  DEFAULT_RETRY_DELAY_MS,
  getCurrentMonthKey,
  GUMO_IA_DISABLED_MESSAGE,
  recordAiUsage,
  resolveAiQuota,
  resolveGumoIAConfig,
} from "./gumo-ia.js";

export const GEMINI_GENERATE_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
export const DEFAULT_IMAGE_MODEL = "gemini-2.5-flash-image";
export const DEFAULT_VISION_MODEL = "gemini-2.5-flash";
export const MAX_AI_UPLOAD_BYTES = 4_000_000;
export const AI_UPLOAD_TYPES = Object.freeze(["image/jpeg", "image/png", "image/webp"]);

// Prompt travado de estúdio: produto 100% fiel (rótulo, formato, cores e proporções).
export const STUDIO_PROMPT = [
  "You are a professional commercial e-commerce product photographer.",
  "Transform this product photo into a clean studio packshot following these strict rules:",
  "1. Preserve the product 100% faithfully: do NOT alter, rewrite, distort, or omit any label, brand text, logo, color, shape, texture, or physical proportion of the product.",
  "2. Place the product perfectly centered in a balanced 1:1 square frame with clean white margin around it.",
  "3. Replace the entire background with a pure white (#FFFFFF) clean studio backdrop, removing all clutter, hands, tables, or distracting elements.",
  "4. Apply soft, uniform softbox studio lighting with a subtle, realistic soft contact shadow directly beneath the product.",
  "5. Return only the final studio product photograph without borders, watermarks, or added text.",
].join("\n");

export const EXTRACTION_PROMPT = [
  "Você lê a embalagem/rótulo de um produto na foto para preencher um catálogo de vendas B2B no Brasil.",
  "Responda SOMENTE com JSON, em português do Brasil, texto simples (sem Markdown, sem emojis).",
  "Campos:",
  '- "nome": nome comercial curto do produto como aparece na embalagem (ex.: "Lanterna LED 300 lm"); vazio se ilegível.',
  '- "descricao": 1 a 2 frases objetivas sobre o produto, só com o que está visível; sem promessas inventadas.',
  '- "marca": marca/fabricante impressa; vazio se não aparecer.',
  '- "unidade": unidade de venda: un, cx, pct, kg, g, l, ml, m, par, kit, dz, rolo ou fd.',
  '- "caracteristicas": até 6 itens curtos lidos da embalagem (medidas, voltagem, quantidade, material, cor).',
  '- "confianca": "alta", "media" ou "baixa" conforme a legibilidade do rótulo.',
  "Nunca invente texto que não esteja legível na foto. Na dúvida, deixe o campo vazio.",
].join("\n");

export const EXTRACTION_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: {
    nome: { type: "STRING" },
    descricao: { type: "STRING" },
    marca: { type: "STRING" },
    unidade: { type: "STRING" },
    caracteristicas: { type: "ARRAY", items: { type: "STRING" } },
    confianca: { type: "STRING", enum: ["alta", "media", "baixa"] },
  },
  required: ["nome", "descricao", "marca", "unidade", "caracteristicas"],
});

import { normalizeExtraction } from "./product-ai-text.js";

export {
  FIELD_LIMITS,
  MAX_CARACTERISTICAS,
  normalizeExtraction,
  normalizeUnit,
  parseAiJson,
  planSuggestions,
  sanitizeSuggestionText,
  SUGGESTION_FIELDS,
} from "./product-ai-text.js";

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const TRANSIENT_MESSAGE =
  "A IA está sobrecarregada no momento (já tentei de novo automaticamente). Seu rascunho foi mantido: toque em “Tentar novamente” em alguns segundos.";

export const PROVIDER_QUOTA_MESSAGE =
  "O serviço de IA atingiu o limite de uso contratado (não é a cota da sua empresa), e tentar de novo agora não resolve. Seu rascunho foi mantido; se continuar, avise suporte@gumovibetech.com.br.";

export const MODEL_UNAVAILABLE_MESSAGE =
  "O modelo de IA desta etapa não está disponível no momento, e tentar de novo não resolve. Seu rascunho foi mantido; avise suporte@gumovibetech.com.br.";

const MAX_LOG_MESSAGE = 500;

/** Texto do provedor seguro para log: sem chave de API, sem base64 e curto. */
function safeLogText(value, apiKey) {
  let text = String(value ?? "");
  if (apiKey) text = text.replaceAll(apiKey, "[chave]");
  return text
    .replace(/AIza[\w-]+/g, "[chave]")
    .replace(/[A-Za-z0-9+/=_-]{80,}/g, "[omitido]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LOG_MESSAGE);
}

/** Resumo do erro HTTP da Gemini → { code, message, quotaIds }. Nunca lança. */
async function readUpstreamError(response) {
  let raw = "";
  try {
    raw = await response.text();
  } catch {
    return { code: "", message: "", quotaIds: [] };
  }
  try {
    const error = JSON.parse(raw)?.error;
    const details = Array.isArray(error?.details) ? error.details : [];
    return {
      code: String(error?.status ?? ""),
      message: String(error?.message ?? ""),
      quotaIds: details.flatMap((d) => (Array.isArray(d?.violations) ? d.violations : [])).map((v) => String(v?.quotaId ?? "")).filter(Boolean),
    };
  } catch {
    return { code: "", message: raw, quotaIds: [] };
  }
}

/**
 * 429 que não passa em segundos: cota diária, modelo sem cota no plano (limit: 0) ou
 * faturamento. Limite por minuto continua sendo sobrecarga temporária.
 */
function isHardQuota({ message, quotaIds }) {
  if (/\blimit:\s*0\b/i.test(message) || quotaIds.some((id) => /PerDay/i.test(id))) return true;
  if (quotaIds.some((id) => /PerMinute/i.test(id))) return false;
  return /exceeded your current quota|billing|credits/i.test(message);
}

/** Uma linha JSON por tentativa com falha (campos filtráveis no Observability da Cloudflare). */
function logUpstreamFailure({ apiKey, model, status, upstream, attempt, willRetry, code, startedAt }) {
  console.error(
    JSON.stringify({
      event: "gemini_generate_content_error",
      model,
      upstreamStatus: status,
      upstreamCode: safeLogText(upstream.code, apiKey),
      upstreamMessage: safeLogText(upstream.message, apiKey),
      quotaIds: upstream.quotaIds.slice(0, 5).map((id) => safeLogText(id, apiKey)),
      code,
      attempt,
      willRetry,
      durationMs: Date.now() - startedAt,
    }),
  );
}

/**
 * POST generateContent com 1 retry automático em 503/429/500 (e falha de rede/timeout).
 * Toda falha é registrada com `console.error` (modelo, status e motivo do provedor).
 * → { ok: true, data, retried } | { ok: false, status, code, retryable, error, retried }
 *   code: "transient" | "provider_quota" | "model_unavailable" | "ai_error"
 */
export async function callGeminiGenerateContent({
  apiKey,
  model,
  body,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  timeoutMs = 55_000,
}) {
  const endpoint = `${GEMINI_GENERATE_BASE}/${encodeURIComponent(model)}:generateContent`;
  const maxAttempts = 2;
  let retried = false;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const startedAt = Date.now();
    const logFailure = (status, upstream, code, willRetry = false) =>
      logUpstreamFailure({ apiKey, model, status, upstream, attempt, willRetry, code, startedAt });
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined,
        body: JSON.stringify(body),
      });
    } catch (error) {
      logFailure(
        null,
        { code: error?.name ?? "", message: error?.message ?? "", quotaIds: [] },
        "transient",
        attempt < maxAttempts,
      );
      if (attempt < maxAttempts) {
        retried = true;
        await sleepImpl(retryDelayMs);
        continue;
      }
      return { ok: false, status: 503, code: "transient", retryable: true, retried, error: TRANSIENT_MESSAGE };
    }

    if (response.ok) {
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!data) {
        logFailure(response.status, { code: "", message: "Resposta sem JSON válido", quotaIds: [] }, "ai_error");
        return { ok: false, status: 502, code: "ai_error", retryable: true, retried, error: "Resposta inválida da IA. Tente novamente." };
      }
      return { ok: true, data, retried };
    }

    const upstream = await readUpstreamError(response);
    const canRetry = response.status === 503 || response.status === 429 || response.status === 500;
    let code = canRetry ? "transient" : "ai_error";
    if (response.status === 429 && isHardQuota(upstream)) code = "provider_quota";
    if (response.status === 404) code = "model_unavailable";
    const willRetry = canRetry && attempt < maxAttempts;
    logFailure(response.status, upstream, code, willRetry);
    if (willRetry) {
      retried = true;
      await sleepImpl(retryDelayMs);
      continue;
    }
    if (code === "transient") {
      return { ok: false, status: 503, code, retryable: true, retried, error: TRANSIENT_MESSAGE };
    }
    if (code === "provider_quota") {
      return { ok: false, status: 503, code, retryable: false, retried, error: PROVIDER_QUOTA_MESSAGE };
    }
    if (code === "model_unavailable") {
      return { ok: false, status: 503, code, retryable: false, retried, error: MODEL_UNAVAILABLE_MESSAGE };
    }
    return {
      ok: false,
      status: 502,
      code: "ai_error",
      retryable: true,
      retried,
      error: "Não foi possível processar a foto com IA agora. Seu rascunho foi mantido; tente novamente.",
    };
  }
  return { ok: false, status: 503, code: "transient", retryable: true, retried, error: TRANSIENT_MESSAGE };
}

function partsOf(data) {
  return data?.candidates?.[0]?.content?.parts ?? [];
}

/** Imagem (data URL) devolvida pela Gemini, ou null. */
export function extractImagePart(data) {
  const part = partsOf(data).find((p) => p?.inlineData?.data || p?.inline_data?.data);
  const inline = part?.inlineData ?? part?.inline_data;
  if (!inline?.data) return null;
  const mime = inline.mimeType || inline.mime_type || "image/png";
  return { mime, dataUrl: `data:${mime};base64,${inline.data}` };
}

export function extractTextPart(data) {
  return partsOf(data)
    .map((p) => (typeof p?.text === "string" ? p.text : ""))
    .join("")
    .trim();
}

export function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Confere Add-on, chave e cota da empresa antes de gastar uma chamada.
 * → { ok: true, config, monthKey } | { ok: false, status, code, retryable, error }
 */
export async function checkPhotoAiAccess(db, { companyId, userEmail, env = null, now = new Date() }) {
  const config = await resolveGumoIAConfig(env);
  if (!config.enabled) {
    return { ok: false, status: 403, code: "disabled", retryable: false, error: GUMO_IA_DISABLED_MESSAGE.replace(/\*\*|`/g, "") };
  }
  if (!config.configured) {
    return { ok: false, status: 503, code: "not_configured", retryable: false, error: "A IA ainda não está configurada no servidor." };
  }
  const monthKey = getCurrentMonthKey(now);
  const quota = await resolveAiQuota(db, { companyId, userEmail, monthKey, defaultLimit: config.monthlyLimit });
  if (quota.used >= quota.limit) {
    return {
      ok: false,
      status: 429,
      code: "quota",
      retryable: false,
      error: `Sua empresa atingiu a cota mensal da Gumô IA (${quota.used}/${quota.limit} usos em ${monthKey}). A cota renova no dia 1º do próximo mês.`,
    };
  }
  // Mesmo teto por login (ADR-004): quem usa várias empresas não soma além da cota.
  if (quota.userUsed >= quota.limit) {
    return {
      ok: false,
      status: 429,
      code: "quota",
      retryable: false,
      error: `Você atingiu a cota mensal da Gumô IA (${quota.userUsed}/${quota.limit} usos em ${monthKey}). A cota renova no dia 1º do próximo mês.`,
    };
  }
  return { ok: true, config, monthKey, quota };
}

function readModel(env, key, fallback) {
  const fromEnv = env?.[key] ?? (typeof process !== "undefined" ? process.env?.[key] : undefined);
  return String(fromEnv ?? "").trim() || fallback;
}

/**
 * Padroniza a foto (estúdio, fundo #FFFFFF 1:1) e conta 1 uso.
 * → { ok: true, image: dataUrl, mime } | { ok: false, status, code, retryable, error }
 */
export async function standardizeProductPhoto(
  db,
  { companyId, userEmail, bytes, mime, env = null, modelEnv = env, fetchImpl, sleepImpl, retryDelayMs, now = new Date() },
) {
  const access = await checkPhotoAiAccess(db, { companyId, userEmail, env, now });
  if (!access.ok) return access;
  const model = readModel(modelEnv, "GEMINI_IMAGE_MODEL", DEFAULT_IMAGE_MODEL);
  const result = await callGeminiGenerateContent({
    apiKey: access.config.apiKey,
    model,
    fetchImpl,
    sleepImpl,
    retryDelayMs,
    body: {
      contents: [{ parts: [{ text: STUDIO_PROMPT }, { inlineData: { mimeType: mime, data: bytesToBase64(bytes) } }] }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "1:1" } },
    },
  });
  if (!result.ok) return result;
  const image = extractImagePart(result.data);
  if (!image) {
    return {
      ok: false,
      status: 422,
      code: "no_image",
      retryable: true,
      error: "A IA não devolveu a foto padronizada. Tente outra foto com o produto inteiro e bem iluminado.",
    };
  }
  await recordAiUsage(db, { userEmail, companyId, monthKey: access.monthKey, model: `foto:${model}`, nowIso: now.toISOString() });
  return { ok: true, image: image.dataUrl, mime: image.mime };
}

/**
 * Lê a embalagem e devolve sugestões limpas; conta 1 uso.
 * → { ok: true, suggestions } | { ok: false, status, code, retryable, error }
 */
export async function extractProductMetadata(
  db,
  { companyId, userEmail, bytes, mime, env = null, modelEnv = env, fetchImpl, sleepImpl, retryDelayMs, now = new Date() },
) {
  const access = await checkPhotoAiAccess(db, { companyId, userEmail, env, now });
  if (!access.ok) return access;
  const model = readModel(modelEnv, "GEMINI_VISION_MODEL", DEFAULT_VISION_MODEL);
  const result = await callGeminiGenerateContent({
    apiKey: access.config.apiKey,
    model,
    fetchImpl,
    sleepImpl,
    retryDelayMs,
    timeoutMs: 30_000,
    body: {
      contents: [{ parts: [{ text: EXTRACTION_PROMPT }, { inlineData: { mimeType: mime, data: bytesToBase64(bytes) } }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: EXTRACTION_SCHEMA, temperature: 0.2 },
    },
  });
  if (!result.ok) return result;
  const suggestions = normalizeExtraction(extractTextPart(result.data));
  if (!suggestions) {
    return {
      ok: false,
      status: 422,
      code: "unreadable",
      retryable: true,
      error: "Não consegui ler a embalagem. Tente uma foto mais próxima do rótulo.",
    };
  }
  await recordAiUsage(db, { userEmail, companyId, monthKey: access.monthKey, model: `embalagem:${model}`, nowIso: now.toISOString() });
  return { ok: true, suggestions };
}

/** Valida o arquivo enviado para a IA. → { ok: true } | { ok: false, error } */
export function validateAiUpload(file) {
  if (!file || typeof file === "string" || !file.size) return { ok: false, error: "Escolha uma foto do produto." };
  if (!AI_UPLOAD_TYPES.includes(file.type)) return { ok: false, error: "Use uma imagem JPG, PNG ou WebP." };
  if (file.size > MAX_AI_UPLOAD_BYTES) return { ok: false, error: "A imagem é muito grande. Use até 4 MB." };
  return { ok: true };
}
