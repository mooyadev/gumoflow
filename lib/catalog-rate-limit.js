// Limites do endpoint público de pedido da vitrine (v1.20.1, ADR-024).
//
// Usa a tabela `auth_rate_limits`, em duas camadas por hora:
//   - `cat:ip:<slug>:<hash>` — tentativas de um mesmo IP na loja;
//   - `cat:store:<slug>`     — teto de pedidos da loja, somando todos os IPs.
// O IP entra só como SHA-256 com o SESSION_SECRET (o mesmo hash do radar, ADR-022).
// Contar e decidir acontecem na mesma instrução: rajadas simultâneas não passam do teto.

import { hashVisitorIp } from "./quote-radar.js";

export const CATALOG_WINDOW_MINUTES = 60;
export const CATALOG_MAX_PER_IP = 5;
export const CATALOG_MAX_PER_STORE = 60;

const WINDOW_MS = CATALOG_WINDOW_MINUTES * 60_000;
const sqlDate = (ms) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

/** Soma 1 na chave (recomeçando se a janela venceu) e diz se ainda cabe no limite. */
async function claim(db, key, max, nowMs) {
  const cutoff = sqlDate(nowMs - WINDOW_MS);
  const row = await db
    .prepare(
      `INSERT INTO auth_rate_limits (key, attempts, window_started_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = CASE WHEN window_started_at <= ? THEN 1 ELSE attempts + 1 END,
         window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
       RETURNING attempts, window_started_at`,
    )
    .bind(key, sqlDate(nowMs), cutoff, cutoff)
    .first();
  if (Number(row?.attempts) <= max) return { allowed: true };
  const startedMs = Date.parse(`${String(row?.window_started_at).replace(" ", "T")}Z`);
  return { allowed: false, retryAfterMinutes: Math.max(1, Math.ceil((startedMs + WINDOW_MS - nowMs) / 60_000)) };
}

/** Conta a tentativa do IP nesta loja. → { allowed: true } | { allowed: false, retryAfterMinutes } */
export async function claimCatalogIpAttempt(db, { slug, ip, secret = "", nowMs = Date.now() }) {
  return claim(db, `cat:ip:${slug}:${await hashVisitorIp(ip, secret)}`, CATALOG_MAX_PER_IP, nowMs);
}

/** Reserva uma vaga no teto da loja. Aproveita para apagar os contadores vencidos da vitrine. */
export async function claimCatalogStoreSlot(db, { slug, nowMs = Date.now() }) {
  // Intervalo na chave primária ("cat;" vem logo depois de "cat:"): não varre a tabela.
  await db
    .prepare("DELETE FROM auth_rate_limits WHERE key >= 'cat:' AND key < 'cat;' AND window_started_at <= ?")
    .bind(sqlDate(nowMs - WINDOW_MS))
    .run();
  return claim(db, `cat:store:${slug}`, CATALOG_MAX_PER_STORE, nowMs);
}
