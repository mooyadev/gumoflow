/**
 * Consulta de CNPJ no servidor (nunca direto do navegador): 3 provedores gratuitos em
 * cascata, timeout de 4 s por provedor e cache de 24 h. Mesmo arquivo no Gumô Núcleo,
 * no Gumô Flow e no Gumô Bid. Todas as dependências (fetch, relógio, cache) são
 * injetáveis para testes sem rede.
 *
 * Regras de cascata:
 * - CNPJ inválido (dígitos verificadores) → 400, sem chamar nenhum provedor.
 * - Erro de rede, timeout, 429, 5xx ou resposta ilegível → tenta o próximo provedor.
 *   Um 4xx inesperado (ex.: 403 de bloqueio na borda) também conta como provedor
 *   indisponível, já que o CNPJ foi validado localmente.
 * - 404 de um provedor (CNPJ inexistente) → encerra com 404, sem consultar os demais.
 * - Todos falharam → 503 amigável (o cadastro manual continua liberado).
 */

import { cleanCnpj, formatCnpj, isValidCnpj, normalizeSituacao } from "./cnpj-format.js";

export const CNPJ_PROVIDER_TIMEOUT_MS = 4000;
export const CNPJ_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const CNPJ_CACHE_MAX_ENTRIES = 500;

export const CNPJ_PROVIDERS = Object.freeze([
  { id: "brasilapi", label: "BrasilAPI", url: (cnpj) => `https://brasilapi.com.br/api/cnpj/v1/${cnpj}` },
  { id: "minhareceita", label: "Minha Receita", url: (cnpj) => `https://minhareceita.org/${cnpj}` },
  { id: "cnpjws", label: "CNPJ.ws", url: (cnpj) => `https://publica.cnpj.ws/cnpj/${cnpj}` },
]);

const text = (value) => (value === null || value === undefined ? "" : String(value).trim());

function formatCep(value) {
  const d = text(value).replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** "11" + "23456789" → "(11) 2345-6789"; aceita o número já com DDD. */
function formatPhone(ddd, number = "") {
  const d = `${text(ddd)}${text(number)}`.replace(/\D/g, "");
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  return d;
}

/** "6201501" → "6201-5/01". */
function formatCnae(code) {
  const d = text(code).replace(/\D/g, "");
  return d.length === 7 ? `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}` : d;
}

function cnaeLine(code, description) {
  const c = formatCnae(code);
  const desc = text(description);
  return c && desc ? `${c} - ${desc}` : c || desc;
}

function joinStreet(type, street) {
  const t = text(type);
  const s = text(street);
  if (!t) return s;
  if (!s) return t;
  return s.toUpperCase().startsWith(t.toUpperCase()) ? s : `${t} ${s}`;
}

function finalize(raw, source, cnpj) {
  return {
    cnpj: formatCnpj(cnpj),
    razao_social: text(raw.razao_social),
    nome_fantasia: text(raw.nome_fantasia),
    situacao_cadastral: normalizeSituacao(raw.situacao_cadastral),
    email: text(raw.email).toLowerCase(),
    telefone: text(raw.telefone),
    cep: formatCep(raw.cep),
    logradouro: text(raw.logradouro),
    numero: text(raw.numero),
    complemento: text(raw.complemento),
    bairro: text(raw.bairro),
    cidade: text(raw.cidade),
    uf: text(raw.uf).toUpperCase(),
    cnae_principal: text(raw.cnae_principal),
    source,
  };
}

/** BrasilAPI (/api/cnpj/v1) e Minha Receita usam o mesmo formato (dados abertos da Receita). */
function normalizeReceitaShape(payload, source, cnpj) {
  return finalize(
    {
      razao_social: payload.razao_social,
      nome_fantasia: payload.nome_fantasia,
      situacao_cadastral: payload.descricao_situacao_cadastral ?? payload.situacao_cadastral,
      email: payload.email,
      telefone: formatPhone(payload.ddd_telefone_1),
      cep: payload.cep,
      logradouro: joinStreet(payload.descricao_tipo_de_logradouro, payload.logradouro),
      numero: payload.numero,
      complemento: payload.complemento,
      bairro: payload.bairro,
      cidade: payload.municipio,
      uf: payload.uf,
      cnae_principal: cnaeLine(payload.cnae_fiscal, payload.cnae_fiscal_descricao),
    },
    source,
    payload.cnpj || cnpj
  );
}

export function normalizeBrasilApi(payload, cnpj = "") {
  return normalizeReceitaShape(payload || {}, "brasilapi", cnpj);
}

export function normalizeMinhaReceita(payload, cnpj = "") {
  return normalizeReceitaShape(payload || {}, "minhareceita", cnpj);
}

/** CNPJ.ws (API pública): dados do estabelecimento ficam em `estabelecimento`. */
export function normalizeCnpjWs(payload, cnpj = "") {
  const p = payload || {};
  const e = p.estabelecimento || {};
  const main = e.atividade_principal || {};
  return finalize(
    {
      razao_social: p.razao_social,
      nome_fantasia: e.nome_fantasia,
      situacao_cadastral: e.situacao_cadastral,
      email: e.email,
      telefone: formatPhone(e.ddd1, e.telefone1),
      cep: e.cep,
      logradouro: joinStreet(e.tipo_logradouro, e.logradouro),
      numero: e.numero,
      complemento: e.complemento,
      bairro: e.bairro,
      cidade: e.cidade?.nome,
      uf: e.estado?.sigla,
      cnae_principal: cnaeLine(main.subclasse || main.id, main.descricao),
    },
    "cnpjws",
    e.cnpj || cnpj
  );
}

const NORMALIZERS = {
  brasilapi: normalizeBrasilApi,
  minhareceita: normalizeMinhaReceita,
  cnpjws: normalizeCnpjWs,
};

/* ============================================================================
   Cache de 24 h: Cache API da Cloudflare quando existir + memória do isolate
   ============================================================================ */

const CACHE_KEY_ORIGIN = "https://cnpj-cache.gumovibetech.com.br/v1/";

export function createCnpjCache({
  ttlMs = CNPJ_CACHE_TTL_MS,
  maxEntries = CNPJ_CACHE_MAX_ENTRIES,
  cacheStorage = globalThis.caches?.default ?? null,
} = {}) {
  const memory = new Map();
  return {
    async get(cnpj, nowMs = Date.now()) {
      const hit = memory.get(cnpj);
      if (hit && hit.expiresAt > nowMs) return hit.data;
      if (hit) memory.delete(cnpj);
      if (cacheStorage && typeof cacheStorage.match === "function") {
        try {
          const res = await cacheStorage.match(new Request(`${CACHE_KEY_ORIGIN}${cnpj}`));
          if (res && res.ok) {
            const data = await res.json();
            memory.set(cnpj, { data, expiresAt: nowMs + ttlMs });
            return data;
          }
        } catch {
          // cache indisponível nunca bloqueia a consulta
        }
      }
      return null;
    },
    async set(cnpj, data, nowMs = Date.now()) {
      if (memory.size >= maxEntries) memory.delete(memory.keys().next().value);
      memory.set(cnpj, { data, expiresAt: nowMs + ttlMs });
      if (cacheStorage && typeof cacheStorage.put === "function") {
        try {
          await cacheStorage.put(
            new Request(`${CACHE_KEY_ORIGIN}${cnpj}`),
            new Response(JSON.stringify(data), {
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": `max-age=${Math.round(ttlMs / 1000)}`,
              },
            })
          );
        } catch {
          // idem
        }
      }
    },
    size() {
      return memory.size;
    },
  };
}

/** Cache compartilhado do isolate (o Worker reaproveita entre requisições). */
export const sharedCnpjCache = createCnpjCache();

/* ============================================================================
   Consulta em cascata
   ============================================================================ */

function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

async function queryProvider(provider, cnpj, { fetchImpl, timeoutMs }) {
  let response;
  try {
    response = await fetchImpl(provider.url(cnpj), {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "GumoVibeTech-CNPJ/1.0" },
      signal: timeoutSignal(timeoutMs),
    });
  } catch (error) {
    const timeout = error?.name === "TimeoutError" || error?.name === "AbortError";
    return { outcome: "retry", reason: timeout ? "timeout" : "network" };
  }

  if (response.status === 404) {
    return { outcome: "not_found" };
  }
  if (!response.ok) {
    return { outcome: "retry", reason: `http_${response.status}` };
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { outcome: "retry", reason: "invalid_json" };
  }
  const data = NORMALIZERS[provider.id](payload, cnpj);
  if (!data.razao_social) {
    return { outcome: "retry", reason: "empty_payload" };
  }
  return { outcome: "found", data };
}

/**
 * Retorna `{ status, body, cached? }`:
 * - 200 `{ ok: true, data }`
 * - 400 / 404 / 503 `{ ok: false, error, code }`
 */
export async function lookupCnpj(
  rawCnpj,
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = CNPJ_PROVIDER_TIMEOUT_MS,
    cache = sharedCnpjCache,
    providers = CNPJ_PROVIDERS,
    nowMs = Date.now(),
  } = {}
) {
  const cnpj = cleanCnpj(rawCnpj);
  const rawDigits = String(rawCnpj ?? "").replace(/\D/g, "");
  if (rawDigits.length !== 14 || !isValidCnpj(cnpj)) {
    return {
      status: 400,
      body: {
        ok: false,
        code: "CNPJ_INVALID",
        error: "CNPJ inválido. Confira os 14 dígitos (00.000.000/0000-00).",
      },
    };
  }

  if (cache) {
    const cached = await cache.get(cnpj, nowMs);
    if (cached) return { status: 200, cached: true, body: { ok: true, data: cached } };
  }

  const attempts = [];
  for (const provider of providers) {
    const result = await queryProvider(provider, cnpj, { fetchImpl, timeoutMs });
    if (result.outcome === "found") {
      if (cache) await cache.set(cnpj, result.data, nowMs);
      return { status: 200, cached: false, body: { ok: true, data: result.data }, attempts };
    }
    if (result.outcome === "not_found") {
      attempts.push({ provider: provider.id, reason: "not_found" });
      return {
        status: 404,
        attempts,
        body: {
          ok: false,
          code: "CNPJ_NOT_FOUND",
          error: "CNPJ não encontrado na Receita Federal. Confira o número ou preencha os dados manualmente.",
        },
      };
    }
    attempts.push({ provider: provider.id, reason: result.reason });
  }

  return {
    status: 503,
    attempts,
    body: {
      ok: false,
      code: "CNPJ_UNAVAILABLE",
      error: "A consulta de CNPJ está indisponível no momento. Preencha os dados manualmente; você pode tentar buscar de novo depois.",
    },
  };
}

/** Cabeçalhos HTTP da resposta: 24 h de cache privado só para CNPJ encontrado. */
export function cnpjResponseHeaders(status) {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": status === 200 ? "private, max-age=86400" : "no-store",
  };
}
