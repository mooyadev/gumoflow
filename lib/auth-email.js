import { canGrant, parseProfile } from "./permissions.js";
import { createD1Session } from "./auth-session-core.js";
import { sendInviteEmail, sendPasswordResetEmail } from "./email-resend.js";
import {
  generateSecureToken,
  hashPassword,
  sha256Hex,
  validatePasswordStrength,
  verifyPassword,
} from "./password.js";

export const RATE_LIMIT_MAX_ATTEMPTS = 5;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutos

// Login: o bloqueio curto vale para o par e-mail + IP. Assim, quem erra a senha de
// outra pessoa a partir de um IP não bloqueia o dono da conta em outro IP. Um limite
// global mais alto por e-mail segue barrando ataques distribuídos, e o limite por IP
// barra quem testa muitos e-mails do mesmo lugar.
export const LOGIN_EMAIL_IP_MAX_ATTEMPTS = 5;
export const LOGIN_EMAIL_GLOBAL_MAX_ATTEMPTS = 30;
export const LOGIN_IP_MAX_ATTEMPTS = 20;

// /recuperar (código de recuperação): mesmo desenho, limites mais baixos.
export const RECOVERY_EMAIL_IP_MAX_ATTEMPTS = 5;
export const RECOVERY_EMAIL_GLOBAL_MAX_ATTEMPTS = 10;
export const RECOVERY_IP_MAX_ATTEMPTS = 20;
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hora
export const INVITE_TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // 48 horas

export const GENERIC_LOGIN_ERROR = "E-mail ou senha inválidos.";
export const GENERIC_FORGOT_MESSAGE =
  "Se este e-mail estiver cadastrado, enviamos as instruções.";
export const GENERIC_RATE_LIMIT_ERROR =
  "Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase().slice(0, 160);
}

export function isValidEmail(email) {
  return EMAIL_RE.test(normalizeEmail(email));
}

function knownIp(clientIp) {
  const ip = String(clientIp ?? "").trim();
  return ip && ip !== "unknown" ? ip : "";
}

/**
 * Chaves de rate limit do login, cada uma com o seu limite.
 * `login:email-ip:` (5) · `login:email:` (30, global) · `login:ip:` (20).
 */
export function buildLoginRateLimitKeys(email, clientIp) {
  const cleanEmail = normalizeEmail(email);
  const ip = knownIp(clientIp);
  return [
    cleanEmail && {
      key: `login:email-ip:${cleanEmail}|${ip || "unknown"}`,
      maxAttempts: LOGIN_EMAIL_IP_MAX_ATTEMPTS,
    },
    cleanEmail && { key: `login:email:${cleanEmail}`, maxAttempts: LOGIN_EMAIL_GLOBAL_MAX_ATTEMPTS },
    ip && { key: `login:ip:${ip}`, maxAttempts: LOGIN_IP_MAX_ATTEMPTS },
  ].filter(Boolean);
}

/** Chaves de rate limit de /recuperar: `recover:email-ip:` (5) · `recover:email:` (10) · `recover:ip:` (20). */
export function buildRecoveryRateLimitKeys(email, clientIp) {
  const cleanEmail = normalizeEmail(email);
  const ip = knownIp(clientIp);
  return [
    cleanEmail && {
      key: `recover:email-ip:${cleanEmail}|${ip || "unknown"}`,
      maxAttempts: RECOVERY_EMAIL_IP_MAX_ATTEMPTS,
    },
    cleanEmail && { key: `recover:email:${cleanEmail}`, maxAttempts: RECOVERY_EMAIL_GLOBAL_MAX_ATTEMPTS },
    ip && { key: `recover:ip:${ip}`, maxAttempts: RECOVERY_IP_MAX_ATTEMPTS },
  ].filter(Boolean);
}

// Aceita "chave" (limite padrão) ou { key, maxAttempts }.
function rateEntry(entry, defaultMax) {
  if (!entry) return null;
  if (typeof entry === "string") return { key: entry, maxAttempts: defaultMax };
  if (!entry.key) return null;
  return { key: entry.key, maxAttempts: Number(entry.maxAttempts) || defaultMax };
}

function toIso(ms) {
  return new Date(ms).toISOString();
}

function parseTimeMs(value) {
  if (!value) return 0;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Verifica se alguma chave de rate limit está bloqueada no momento.
 */
export async function checkRateLimits(db, keys, { nowMs = Date.now() } = {}) {
  let maxRetryAfterSec = 0;

  for (const entry of keys) {
    const key = rateEntry(entry, RATE_LIMIT_MAX_ATTEMPTS)?.key;
    if (!key) continue;
    const row = await db
      .prepare("SELECT key, attempts, window_started_at, locked_until FROM auth_rate_limits WHERE key = ?")
      .bind(key)
      .first();

    if (!row) continue;

    const lockedUntilMs = parseTimeMs(row.locked_until);
    if (lockedUntilMs > nowMs) {
      const retrySec = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000));
      if (retrySec > maxRetryAfterSec) maxRetryAfterSec = retrySec;
    }
  }

  return {
    blocked: maxRetryAfterSec > 0,
    retryAfterSec: maxRetryAfterSec,
  };
}

/**
 * Registra uma tentativa/falha nas chaves de rate limit (padrão: 5 em 15 minutos).
 * Cada chave pode trazer o próprio limite: { key, maxAttempts }.
 */
export async function recordRateLimitAttempt(
  db,
  keys,
  {
    nowMs = Date.now(),
    maxAttempts = RATE_LIMIT_MAX_ATTEMPTS,
    windowMs = RATE_LIMIT_WINDOW_MS,
  } = {},
) {
  const nowIso = toIso(nowMs);
  let locked = false;

  for (const entry of keys) {
    const rate = rateEntry(entry, maxAttempts);
    if (!rate) continue;
    const { key } = rate;
    const row = await db
      .prepare("SELECT key, attempts, window_started_at, locked_until FROM auth_rate_limits WHERE key = ?")
      .bind(key)
      .first();

    const windowStartMs = parseTimeMs(row?.window_started_at);
    const windowExpired = !row || windowStartMs <= 0 || nowMs - windowStartMs >= windowMs;
    const nextAttempts = windowExpired ? 1 : Number(row.attempts || 0) + 1;
    const nextWindowStart = windowExpired ? nowIso : row.window_started_at;
    const nextLockedUntil = nextAttempts >= rate.maxAttempts ? toIso(nowMs + windowMs) : null;

    if (nextLockedUntil) locked = true;

    await db
      .prepare(
        `INSERT INTO auth_rate_limits (key, attempts, window_started_at, locked_until)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           attempts = excluded.attempts,
           window_started_at = excluded.window_started_at,
           locked_until = excluded.locked_until`,
      )
      .bind(key, nextAttempts, nextWindowStart, nextLockedUntil)
      .run();
  }

  return { locked };
}

export async function clearRateLimits(db, keys) {
  for (const entry of keys) {
    const key = rateEntry(entry, RATE_LIMIT_MAX_ATTEMPTS)?.key;
    if (!key) continue;
    await db.prepare("DELETE FROM auth_rate_limits WHERE key = ?").bind(key).run();
  }
}

/**
 * Gera token aleatório de 32 bytes, invalida tokens anteriores do mesmo propósito
 * e persiste APENAS o hash SHA-256 em `password_reset_tokens`.
 */
export async function issuePasswordActionToken(
  db,
  { userId, purpose, ttlMs, nowMs = Date.now() },
) {
  const cleanUserId = String(userId);
  const nowIso = toIso(nowMs);
  const expiresAt = toIso(nowMs + ttlMs);

  await db
    .prepare(
      "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL",
    )
    .bind(nowIso, cleanUserId, purpose)
    .run();

  const rawToken = generateSecureToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const id = `prt_${generateSecureToken(16)}`;

  await db
    .prepare(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, purpose, expires_at, used_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    )
    .bind(id, cleanUserId, tokenHash, purpose, expiresAt, nowIso)
    .run();

  return { id, rawToken, tokenHash, purpose, expiresAt, createdAt: nowIso };
}

/**
 * Fluxo POST /api/auth/login (PBKDF2 + Rate Limit por e-mail+IP + Sessão HttpOnly).
 */
export async function handleEmailLogin(
  { db, email: rawEmail, password: rawPassword, clientIp = "unknown", sessionSecret = "" },
  { nowMs = Date.now() } = {},
) {
  const email = normalizeEmail(rawEmail);
  const password = String(rawPassword ?? "");
  const rateKeys = buildLoginRateLimitKeys(email, clientIp);

  const limitStatus = await checkRateLimits(db, rateKeys, { nowMs });
  if (limitStatus.blocked) {
    return {
      status: 429,
      retryAfterSec: limitStatus.retryAfterSec,
      body: { error: GENERIC_RATE_LIMIT_ERROR },
    };
  }

  if (!isValidEmail(email) || !password) {
    await recordRateLimitAttempt(db, rateKeys, { nowMs });
    return {
      status: 401,
      body: { error: GENERIC_LOGIN_ERROR },
    };
  }

  const user = await db
    .prepare(
      "SELECT id, name, email, password_hash, auth_provider, active, is_owner FROM users WHERE lower(email) = ?",
    )
    .bind(email)
    .first();

  const isActive = user && user.active !== 0 && user.active !== false;
  const passwordValid = isActive && user.password_hash ? await verifyPassword(password, user.password_hash) : false;

  if (!isActive || !passwordValid) {
    await recordRateLimitAttempt(db, rateKeys, { nowMs });
    return {
      status: 401,
      body: { error: GENERIC_LOGIN_ERROR },
    };
  }

  // Sucesso: zera o par e-mail+IP e o contador global do e-mail (o do IP fica).
  await clearRateLimits(
    db,
    rateKeys.filter((entry) => !entry.key.startsWith("login:ip:")),
  );

  const session = await createD1Session(db, user.id, { sessionSecret, nowMs });

  return {
    status: 200,
    session,
    body: {
      ok: true,
      redirectTo: "/pedidos",
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    },
  };
}

/**
 * Fluxo POST /api/auth/forgot-password (Rate Limit + Token 1h SHA-256 + Resend + Resposta Neutra 200).
 */
export async function handleForgotPassword(
  { db, email: rawEmail, origin, clientIp = "unknown", env = null, fetchImpl = globalThis.fetch },
  { nowMs = Date.now() } = {},
) {
  const email = normalizeEmail(rawEmail);
  const ipKey = clientIp && clientIp !== "unknown" ? `forgot:ip:${clientIp}` : "";
  const emailKey = email ? `forgot:email:${email}` : "";
  const rateKeys = [emailKey, ipKey].filter(Boolean);

  const limitStatus = await checkRateLimits(db, rateKeys, { nowMs });
  if (limitStatus.blocked) {
    return {
      status: 429,
      retryAfterSec: limitStatus.retryAfterSec,
      body: { error: GENERIC_RATE_LIMIT_ERROR },
    };
  }

  await recordRateLimitAttempt(db, rateKeys, { nowMs });

  let emailResult = null;
  let issuedToken = null;

  if (isValidEmail(email)) {
    const user = await db
      .prepare("SELECT id, name, email, active FROM users WHERE lower(email) = ?")
      .bind(email)
      .first();

    const isActive = user && user.active !== 0 && user.active !== false;
    if (isActive) {
      issuedToken = await issuePasswordActionToken(db, {
        userId: user.id,
        purpose: "reset",
        ttlMs: RESET_TOKEN_TTL_MS,
        nowMs,
      });

      const cleanOrigin = String(origin || "https://flow.gumovibetech.com.br").replace(/\/+$/, "");
      const actionUrl = `${cleanOrigin}/redefinir-senha?token=${encodeURIComponent(issuedToken.rawToken)}`;

      emailResult = await sendPasswordResetEmail(
        {
          to: user.email,
          name: user.name,
          actionUrl,
        },
        { env, fetchImpl },
      );
    }
  }

  return {
    status: 200,
    emailResult,
    body: {
      ok: true,
      message: GENERIC_FORGOT_MESSAGE,
    },
  };
}

/**
 * Fluxo POST /api/auth/reset-password (Força de senha + Token SHA-256 + Uso Único + PBKDF2).
 */
export async function handleResetPassword(
  { db, token: rawToken, password: rawPassword },
  { nowMs = Date.now() } = {},
) {
  const token = String(rawToken ?? "").trim();
  const password = String(rawPassword ?? "");

  if (!token || token.length < 32) {
    return {
      status: 400,
      body: { error: "Link inválido ou expirado. Solicite um novo link." },
    };
  }

  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    return {
      status: 400,
      body: { error: strength.error },
    };
  }

  const tokenHash = await sha256Hex(token);
  const record = await db
    .prepare(
      "SELECT id, user_id, purpose, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?",
    )
    .bind(tokenHash)
    .first();

  if (!record || record.used_at || parseTimeMs(record.expires_at) <= nowMs) {
    return {
      status: 400,
      body: { error: "Link inválido ou expirado. Solicite um novo link." },
    };
  }

  const userIdNum = Number(record.user_id);
  const userLookupId = Number.isInteger(userIdNum) && userIdNum > 0 ? userIdNum : record.user_id;

  const user = await db
    .prepare("SELECT id, email, auth_provider, active FROM users WHERE id = ?")
    .bind(userLookupId)
    .first();

  if (!user || user.active === 0 || user.active === false) {
    return {
      status: 400,
      body: { error: "Link inválido ou expirado. Solicite um novo link." },
    };
  }

  const nowIso = toIso(nowMs);
  const consumeResult = await db
    .prepare("UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL")
    .bind(nowIso, record.id)
    .run();

  if (consumeResult?.meta && consumeResult.meta.changes === 0) {
    return {
      status: 400,
      body: { error: "Este link já foi utilizado. Solicite um novo link se precisar." },
    };
  }

  const passwordHash = await hashPassword(password);
  const currentProvider = String(user.auth_provider || "password").toLowerCase();
  const nextProvider =
    currentProvider === "google" || currentProvider === "microsoft" || currentProvider === "both"
      ? "both"
      : "password";

  await db
    .prepare(
      "UPDATE users SET password_hash = ?, auth_provider = ?, password_updated_at = ? WHERE id = ?",
    )
    .bind(passwordHash, nextProvider, nowIso, user.id)
    .run();

  // Encerra outros tokens abertos e sessões anteriores para segurança imediata.
  await db
    .prepare("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL")
    .bind(nowIso, String(user.id))
    .run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  await clearRateLimits(db, [`login:email:${normalizeEmail(user.email)}`]);

  return {
    status: 200,
    body: {
      ok: true,
      message: "Senha definida com sucesso. Você já pode entrar com seu e-mail e nova senha.",
    },
  };
}

const EXISTING_USER_PUBLIC = (user) => ({ id: user.id, email: user.email, name: user.name });

const INSERT_MEMBER_SQL =
  "INSERT OR IGNORE INTO company_users (company_id, user_id, role, permissions) VALUES (?, ?, ?, ?)";

const memberProfile = ({ role, permissions }) => [
  role,
  permissions.length > 0 ? JSON.stringify(permissions) : null,
];

async function handleExistingUserInvite(db, { targetUser, targetCompany, isPlatformOwner, profile }) {
  const isInactive = targetUser.active === 0 || targetUser.active === false;

  let alreadyLinked = false;
  if (targetCompany) {
    const isCompanyOwner = await db
      .prepare("SELECT id FROM companies WHERE id = ? AND user_id = ?")
      .bind(targetCompany.id, targetUser.id)
      .first();
    const isMember = isCompanyOwner
      ? null
      : await db
          .prepare("SELECT user_id, active FROM company_users WHERE company_id = ? AND user_id = ?")
          .bind(targetCompany.id, targetUser.id)
          .first();
    alreadyLinked = Boolean(isCompanyOwner || isMember);
    // Desativado nesta loja: quem reativa é o dono, na lista da Equipe. Convite nunca reativa.
    if (isMember && Number(isMember.active) === 0) {
      return {
        status: 409,
        body: { error: "Esta pessoa já foi da equipe e está desativada. Use Reativar na lista de pessoas da Equipe." },
      };
    }
  }

  if (alreadyLinked) {
    return {
      status: 200,
      emailResult: null,
      body: {
        ok: true,
        existingUser: true,
        linked: false,
        emailSent: false,
        message: isInactive
          ? "Este usuário já faz parte da empresa, mas está desativado. Reative-o pela lista de usuários."
          : "Este usuário já tem acesso a esta empresa. Para trocar a senha, ele deve usar \"Esqueci minha senha\" na tela de login.",
        user: EXISTING_USER_PUBLIC(targetUser),
      },
    };
  }

  if (!isPlatformOwner) {
    return {
      status: 409,
      body: {
        error:
          "Este e-mail já possui uma conta no Gumô Flow. Por segurança, só o suporte Gumô (suporte@gumovibetech.com.br) pode vincular essa conta à sua empresa.",
      },
    };
  }

  if (!targetCompany) {
    return {
      status: 409,
      body: {
        error:
          "Este e-mail já possui uma conta no Gumô Flow. Selecione uma empresa para vincular o usuário existente.",
      },
    };
  }

  // Dono da plataforma: apenas vincula a conta existente, sem token e sem reativação.
  await db
    .prepare(INSERT_MEMBER_SQL)
    .bind(targetCompany.id, targetUser.id, ...memberProfile(profile))
    .run();

  return {
    status: 200,
    emailResult: null,
    body: {
      ok: true,
      existingUser: true,
      linked: true,
      emailSent: false,
      message: isInactive
        ? `Conta existente vinculada à empresa ${targetCompany.name}. O usuário continua desativado até ser reativado manualmente.`
        : `Conta existente vinculada à empresa ${targetCompany.name}. O usuário entra com a senha que já possui.`,
      user: EXISTING_USER_PUBLIC(targetUser),
    },
  };
}

/**
 * Fluxo POST /api/auth/invite (Protegido para owner/admin: cria ou localiza usuário + token 48h + Resend).
 */
export async function handleAuthInvite(
  {
    db,
    actor,
    email: rawEmail,
    name: rawName,
    companyId: rawCompanyId,
    companyName: rawCompanyName,
    canManageTargetCompany = false,
    actorAccess = null,
    role = "vendedor",
    permissions = [],
    origin,
    env = null,
    fetchImpl = globalThis.fetch,
  },
  { nowMs = Date.now() } = {},
) {
  if (!actor?.id) {
    return { status: 401, body: { error: "Autenticação obrigatória." } };
  }

  const isPlatformOwner = Boolean(actor.isOwner || actor.is_owner);
  if (!isPlatformOwner && !canManageTargetCompany) {
    return { status: 403, body: { error: "Apenas administradores ou donos podem enviar convites." } };
  }

  const profile = parseProfile({ role, permissions });
  if (!profile) {
    return { status: 400, body: { error: "Escolha um perfil válido para a pessoa convidada." } };
  }
  if (!isPlatformOwner && !canGrant(actorAccess, profile)) {
    return { status: 403, body: { error: "Você só pode convidar com os módulos que também tem. Para criar outro dono, peça a um dono." } };
  }

  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) {
    return { status: 400, body: { error: "Informe um e-mail válido para enviar o convite." } };
  }

  const cleanName = String(rawName || "").trim().slice(0, 80);
  const companyId = Number(rawCompanyId) > 0 ? Number(rawCompanyId) : null;
  let targetCompany = null;

  if (companyId) {
    targetCompany = await db
      .prepare("SELECT id, name FROM companies WHERE id = ? AND archived_at IS NULL")
      .bind(companyId)
      .first();
    if (!targetCompany) {
      return { status: 400, body: { error: "Empresa selecionada não encontrada." } };
    }
  } else if (!isPlatformOwner) {
    return { status: 403, body: { error: "Selecione uma empresa válida da sua conta." } };
  }

  const resolvedCompanyName = targetCompany
    ? String(targetCompany.name || "")
    : String(rawCompanyName || "").trim().slice(0, 80) || "Minha empresa";

  let targetUser = await db
    .prepare("SELECT id, name, email, active FROM users WHERE lower(email) = ?")
    .bind(email)
    .first();

  if (!targetUser) {
    const fallbackName = cleanName || email.split("@")[0];
    await db
      .prepare(
        "INSERT INTO users (name, email, password_hash, auth_provider, active) VALUES (?, ?, '', 'password', 1)",
      )
      .bind(fallbackName, email)
      .run();

    targetUser = await db
      .prepare("SELECT id, name, email, active FROM users WHERE lower(email) = ?")
      .bind(email)
      .first();

    if (!targetUser) {
      return { status: 500, body: { error: "Não foi possível preparar o usuário convidado." } };
    }

    if (targetCompany) {
      await db
        .prepare(INSERT_MEMBER_SQL)
        .bind(targetCompany.id, targetUser.id, ...memberProfile(profile))
        .run();
    } else if (isPlatformOwner) {
      await db
        .prepare("INSERT INTO companies (user_id, name) VALUES (?, ?)")
        .bind(targetUser.id, resolvedCompanyName)
        .run();
    }
  } else {
    // F-P0-3: e-mail já cadastrado. NUNCA reativa o usuário, NUNCA gera token de
    // redefinição de senha e NUNCA devolve `inviteUrl` — isso permitiria que o admin
    // de uma empresa tomasse a conta de alguém de outra empresa. Somente o dono da
    // plataforma pode vincular um usuário existente a outra empresa; a pessoa segue
    // entrando com a própria senha (ou usa "Esqueci minha senha" por conta própria).
    return handleExistingUserInvite(db, {
      targetUser,
      targetCompany,
      isPlatformOwner,
      profile,
    });
  }

  const issued = await issuePasswordActionToken(db, {
    userId: targetUser.id,
    purpose: "invite",
    ttlMs: INVITE_TOKEN_TTL_MS,
    nowMs,
  });

  const cleanOrigin = String(origin || "https://flow.gumovibetech.com.br").replace(/\/+$/, "");
  const actionUrl = `${cleanOrigin}/redefinir-senha?token=${encodeURIComponent(issued.rawToken)}`;

  const emailResult = await sendInviteEmail(
    {
      to: targetUser.email,
      name: cleanName || targetUser.name,
      companyName: targetCompany ? targetCompany.name : resolvedCompanyName,
      actionUrl,
    },
    { env, fetchImpl },
  );

  return {
    status: 200,
    emailResult,
    body: {
      ok: true,
      emailSent: Boolean(emailResult.ok),
      skipped: Boolean(emailResult.skipped),
      emailError: emailResult.ok ? null : emailResult.error || null,
      expiresAt: issued.expiresAt,
      // Só chega aqui quando um usuário NOVO acabou de ser criado (F-P0-3).
      inviteUrl: emailResult.ok ? undefined : actionUrl,
      message: emailResult.ok
        ? `Link de acesso enviado por e-mail para ${targetUser.email}.`
        : `Usuário autorizado preparado. E-mail não enviado (${emailResult.error || "serviço indisponível"}) — use o link gerado manualmente.`,
      user: {
        id: targetUser.id,
        email: targetUser.email,
        name: targetUser.name,
      },
    },
  };
}

/**
 * Fluxo de /recuperar: troca a senha com o código de recuperação da conta.
 * Rate limit por e-mail+IP (5), global por e-mail (10) e por IP (20); só contas
 * ativas (`active = 1`). A mesma resposta genérica para e-mail ou código errado.
 */
export async function handleRecoveryCodeReset(
  { db, email: rawEmail, code, password: rawPassword, clientIp = "unknown" },
  { nowMs = Date.now(), verify = verifyPassword, hash = hashPassword } = {},
) {
  const email = normalizeEmail(rawEmail);
  const password = String(rawPassword ?? "");
  const cleanCode = String(code ?? "");
  const rateKeys = buildRecoveryRateLimitKeys(email, clientIp);

  const limitStatus = await checkRateLimits(db, rateKeys, { nowMs });
  if (limitStatus.blocked) {
    return { status: 429, error: "rate_limit", retryAfterSec: limitStatus.retryAfterSec };
  }

  if (password.length < 8) {
    return { status: 400, error: "curta" };
  }

  const user = isValidEmail(email) && cleanCode
    ? await db
        .prepare("SELECT id, recovery_hash, active FROM users WHERE lower(email) = ? AND active = 1")
        .bind(email)
        .first()
    : null;

  const valid = Boolean(user?.recovery_hash) && (await verify(cleanCode, user.recovery_hash));
  if (!valid) {
    await recordRateLimitAttempt(db, rateKeys, { nowMs });
    return { status: 401, error: "1" };
  }

  await db
    .prepare("UPDATE users SET password_hash = ?, password_updated_at = ? WHERE id = ?")
    .bind(await hash(password), toIso(nowMs), user.id)
    .run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  await clearRateLimits(db, rateKeys.filter((entry) => !entry.key.startsWith("recover:ip:")));

  return { status: 200 };
}

