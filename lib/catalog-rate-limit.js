// Rate limit para o endpoint público de criação de pedido do catálogo online.
// Usa a tabela `auth_rate_limits` já existente no D1.
// Chave: "cat:<slug>:<ip_hash>" — 5 tentativas por slug+IP em 60 minutos.

const CATALOG_WINDOW_MINUTES = 60;
const CATALOG_MAX_ATTEMPTS = 5;

function hashIp(ip) {
  // Hash simples e determinístico para evitar guardar o IP bruto.
  // Não precisa ser criptográfico: só para diferenciar origens.
  let h = 0;
  const str = String(ip ?? "");
  for (let i = 0; i < str.length; i += 1) {
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}

function rateLimitKey(slug, ip) {
  return `cat:${slug}:${hashIp(ip)}`;
}

/**
 * Verifica se a chave slug+IP está bloqueada.
 * Retorna { allowed: true } ou { allowed: false, retryAfterMinutes }.
 */
export async function checkCatalogRateLimit(db, slug, ip) {
  const key = rateLimitKey(slug, ip);
  const row = await db
    .prepare("SELECT attempts, window_started_at, locked_until FROM auth_rate_limits WHERE key = ?")
    .bind(key)
    .first();

  if (!row) return { allowed: true };

  const now = new Date();
  // Janela expirada: libera.
  const windowStart = new Date(row.window_started_at);
  const windowAgeMinutes = (now - windowStart) / 60_000;
  if (windowAgeMinutes >= CATALOG_WINDOW_MINUTES) return { allowed: true };

  // Bloqueio explícito ainda ativo.
  if (row.locked_until) {
    const lockedUntil = new Date(row.locked_until);
    if (lockedUntil > now) {
      const retryAfterMinutes = Math.ceil((lockedUntil - now) / 60_000);
      return { allowed: false, retryAfterMinutes };
    }
  }

  if (Number(row.attempts) >= CATALOG_MAX_ATTEMPTS) {
    // Bloqueio sem locked_until (retrocompatibilidade): aplica janela completa.
    const retryAfterMinutes = Math.ceil(CATALOG_WINDOW_MINUTES - windowAgeMinutes);
    return { allowed: false, retryAfterMinutes: Math.max(1, retryAfterMinutes) };
  }

  return { allowed: true };
}

/**
 * Incrementa o contador de tentativas para slug+IP.
 * Cria o registro se não existir; reseta a janela quando ela expirou.
 */
export async function incrementCatalogRateLimit(db, slug, ip) {
  const key = rateLimitKey(slug, ip);
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);

  const row = await db
    .prepare("SELECT attempts, window_started_at FROM auth_rate_limits WHERE key = ?")
    .bind(key)
    .first();

  if (!row) {
    await db
      .prepare(
        "INSERT INTO auth_rate_limits (key, attempts, window_started_at) VALUES (?, 1, ?)",
      )
      .bind(key, now)
      .run();
    return;
  }

  const windowStart = new Date(row.window_started_at);
  const windowAgeMinutes = (Date.now() - windowStart) / 60_000;

  if (windowAgeMinutes >= CATALOG_WINDOW_MINUTES) {
    // Janela expirada: recomeça do zero.
    await db
      .prepare(
        "UPDATE auth_rate_limits SET attempts = 1, window_started_at = ?, locked_until = NULL WHERE key = ?",
      )
      .bind(now, key)
      .run();
  } else {
    const newAttempts = Number(row.attempts) + 1;
    let lockedUntil = null;
    if (newAttempts >= CATALOG_MAX_ATTEMPTS) {
      const unlockAt = new Date(windowStart.getTime() + CATALOG_WINDOW_MINUTES * 60_000);
      lockedUntil = unlockAt.toISOString().replace("T", " ").slice(0, 19);
    }
    await db
      .prepare(
        "UPDATE auth_rate_limits SET attempts = ?, locked_until = ? WHERE key = ?",
      )
      .bind(newAttempts, lockedUntil, key)
      .run();
  }
}
