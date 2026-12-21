/**
 * Complemento opcional da consulta de CNPJ via Google Places API (New) — Text Search.
 * Mesmo arquivo no Gumô Núcleo, no Gumô Flow e no Gumô Bid. Sem aliases "@/" e com
 * fetch / D1 / relógio injetáveis para testes sem rede.
 *
 * Regras (Termos de Uso da Google Maps Platform + cota gratuita):
 * - A chave `GOOGLE_PLACES_API_KEY` vive só no Worker (secret); o navegador nunca a vê
 *   e nunca chama places.googleapis.com.
 * - Trava diária rígida de 30 consultas (`GOOGLE_PLACES_DAILY_LIMIT`) num contador em D1:
 *   30 × 31 dias = 930 < 1.000/mês (Text Search Enterprise gratuito). A vaga é reservada
 *   ANTES da chamada (atômico, `UPDATE … WHERE count < limite`), então erro também conta e
 *   duas requisições simultâneas nunca passam do limite. Sem D1 → não consulta (fail-closed).
 * - NADA retornado pelo Places (nome, endereço, telefone, site) é gravado em D1, KV, Cache
 *   API ou memória do isolate: a tabela guarda só (dia, contador). A resposta HTTP sai com
 *   `Cache-Control: no-store` e a UI mostra "Fonte: Google Maps" abaixo do resultado.
 */

export const GOOGLE_PLACES_DAILY_LIMIT = 30;
export const GOOGLE_PLACES_TIMEOUT_MS = 6000;
export const GOOGLE_PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
export const GOOGLE_PLACES_ATTRIBUTION = "Fonte: Google Maps";
export const GOOGLE_PLACES_QUOTA_TABLE = "google_places_daily_quota";

/** Só os campos exibidos (o FieldMask define o SKU cobrado: telefone/site = Enterprise). */
export const GOOGLE_PLACES_FIELD_MASK = [
  "places.displayName",
  "places.formattedAddress",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.googleMapsUri",
].join(",");

const text = (value) => (value === null || value === undefined ? "" : String(value).trim());

/** Dia corrente no fuso de Brasília ("2026-12-21"): a trava vira à meia-noite local. */
export function placesDayKey(nowMs = Date.now()) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(nowMs));
  } catch {
    return new Date(nowMs - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
}

/** Texto de busca a partir dos dados PÚBLICOS da Receita (nome + cidade/UF). */
export function buildPlacesQuery(company = {}) {
  const name = text(company.nome_fantasia) || text(company.razao_social);
  if (!name) return "";
  const place = [text(company.cidade), text(company.uf)].filter(Boolean).join(" ");
  return [name, place].filter(Boolean).join(", ");
}

/* ============================================================================
   Trava diária em D1 — só contador, nenhum dado do Places
   ============================================================================ */

const QUOTA_SCHEMA = `CREATE TABLE IF NOT EXISTS ${GOOGLE_PLACES_QUOTA_TABLE} (
  day_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
)`;

/**
 * Reserva 1 consulta do dia. Retorna `{ allowed, used, limit, remaining }`.
 * Atômico: o INSERT cria a linha do dia (0) e o UPDATE só incrementa abaixo do limite.
 */
export async function reservePlacesQuota(db, { nowMs = Date.now(), limit = GOOGLE_PLACES_DAILY_LIMIT } = {}) {
  if (!db || typeof db.prepare !== "function") {
    return { allowed: false, used: 0, limit, remaining: 0, reason: "no_db" };
  }
  const day = placesDayKey(nowMs);
  await db.prepare(QUOTA_SCHEMA).run();
  await db
    .prepare(`INSERT OR IGNORE INTO ${GOOGLE_PLACES_QUOTA_TABLE} (day_key, count) VALUES (?, 0)`)
    .bind(day)
    .run();
  const updated = await db
    .prepare(`UPDATE ${GOOGLE_PLACES_QUOTA_TABLE} SET count = count + 1 WHERE day_key = ? AND count < ?`)
    .bind(day, limit)
    .run();
  const row = await db
    .prepare(`SELECT count FROM ${GOOGLE_PLACES_QUOTA_TABLE} WHERE day_key = ?`)
    .bind(day)
    .first();
  const used = Math.min(Number(row?.count ?? limit), limit);
  const allowed = Number(updated?.meta?.changes ?? 0) > 0;
  // Limpa dias antigos (só contadores) para a tabela não crescer.
  try {
    await db.prepare(`DELETE FROM ${GOOGLE_PLACES_QUOTA_TABLE} WHERE day_key < ?`).bind(day).run();
  } catch {
    // limpeza nunca bloqueia
  }
  return { allowed, used, limit, remaining: Math.max(0, limit - used), day };
}

/** Uso do dia sem reservar (para exibir "N de 30 hoje"). */
export async function readPlacesQuota(db, { nowMs = Date.now(), limit = GOOGLE_PLACES_DAILY_LIMIT } = {}) {
  if (!db || typeof db.prepare !== "function") return { used: 0, limit, remaining: 0 };
  await db.prepare(QUOTA_SCHEMA).run();
  const row = await db
    .prepare(`SELECT count FROM ${GOOGLE_PLACES_QUOTA_TABLE} WHERE day_key = ?`)
    .bind(placesDayKey(nowMs))
    .first();
  const used = Math.min(Number(row?.count ?? 0), limit);
  return { used, limit, remaining: Math.max(0, limit - used) };
}

/* ============================================================================
   Chamada ao Text Search (New)
   ============================================================================ */

export function normalizePlace(place) {
  const p = place || {};
  return {
    nome: text(p.displayName?.text ?? p.displayName),
    endereco: text(p.formattedAddress),
    telefone: text(p.nationalPhoneNumber) || text(p.internationalPhoneNumber),
    telefone_internacional: text(p.internationalPhoneNumber),
    site: /^https?:\/\//i.test(text(p.websiteUri)) ? text(p.websiteUri) : "",
    google_maps_uri: /^https:\/\//i.test(text(p.googleMapsUri)) ? text(p.googleMapsUri) : "",
  };
}

function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

const fail = (status, code, error, extra = {}) => ({ status, body: { ok: false, code, error, ...extra } });

/**
 * Busca o telefone comercial no Google Maps a partir dos dados da Receita.
 * Retorna `{ status, body }` — 200 `{ ok, data: { nome, endereco, telefone, … } | null,
 * attribution, quota }` ou erro amigável. Nunca grava o resultado em lugar nenhum.
 */
export async function searchPlacesPhone(
  company,
  { apiKey, db, fetchImpl = globalThis.fetch, nowMs = Date.now(), limit = GOOGLE_PLACES_DAILY_LIMIT, timeoutMs = GOOGLE_PLACES_TIMEOUT_MS } = {}
) {
  if (!text(apiKey)) {
    return fail(503, "PLACES_NOT_CONFIGURED", "Busca no Google Maps não configurada neste ambiente.");
  }
  const textQuery = buildPlacesQuery(company);
  if (!textQuery) {
    return fail(400, "PLACES_NO_QUERY", "Busque o CNPJ primeiro para saber o nome da empresa.");
  }

  let quota;
  try {
    quota = await reservePlacesQuota(db, { nowMs, limit });
  } catch {
    quota = { allowed: false, reason: "db_error", used: 0, limit, remaining: 0 };
  }
  if (!quota.allowed) {
    if (quota.reason === "no_db" || quota.reason === "db_error") {
      return fail(503, "PLACES_QUOTA_UNAVAILABLE", "Não foi possível verificar o limite diário do Google Maps. Tente mais tarde.");
    }
    return fail(
      429,
      "PLACES_DAILY_LIMIT",
      `Limite diário de ${limit} buscas no Google Maps atingido. Tente amanhã ou preencha o telefone manualmente.`,
      { quota: { used: quota.used, limit, remaining: 0 } }
    );
  }
  const quotaInfo = { used: quota.used, limit, remaining: quota.remaining };

  let response;
  try {
    response = await fetchImpl(GOOGLE_PLACES_TEXT_SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK,
      },
      body: JSON.stringify({ textQuery, languageCode: "pt-BR", regionCode: "BR", pageSize: 1 }),
      signal: timeoutSignal(timeoutMs),
    });
  } catch {
    return fail(503, "PLACES_UNAVAILABLE", "O Google Maps não respondeu agora. Tente de novo em instantes.", { quota: quotaInfo });
  }
  if (!response.ok) {
    return fail(503, "PLACES_UNAVAILABLE", "O Google Maps não respondeu agora. Tente de novo em instantes.", {
      quota: quotaInfo,
    });
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    return fail(503, "PLACES_UNAVAILABLE", "Resposta ilegível do Google Maps.", { quota: quotaInfo });
  }

  const first = Array.isArray(payload?.places) ? payload.places[0] : null;
  return {
    status: 200,
    body: {
      ok: true,
      data: first ? normalizePlace(first) : null,
      attribution: GOOGLE_PLACES_ATTRIBUTION,
      quota: quotaInfo,
    },
  };
}

/** Sem cache em nenhuma camada (navegador, proxy, CDN). */
export function placesResponseHeaders() {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
  };
}
