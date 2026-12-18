// Núcleo de sessão HMAC-SHA256 via Web Crypto API (compatível com Cloudflare Workers e Node.js).
import { generateSecureToken, sha256Hex } from "./password.js";

export const SESSION_COOKIE = "session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 dias

const encoder = new TextEncoder();

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(base64Url) {
  if (typeof base64Url !== "string" || !base64Url) {
    throw new Error("Base64URL inválido");
  }
  const normalized = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret, usages) {
  return globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  );
}

/**
 * Assina o token de sessão com HMAC-SHA256 quando SESSION_SECRET está configurado (>= 16 chars).
 * Mantém fallback limpo para o token aleatório de 32 bytes persistido na tabela `sessions`.
 */
export async function signSessionCookieValue(rawToken, sessionSecret = "") {
  const token = String(rawToken || "").trim();
  if (!token) throw new Error("Token de sessão obrigatório.");
  const secret = String(sessionSecret || "").trim();
  if (secret.length < 16) {
    return token;
  }

  const key = await importHmacKey(secret, ["sign"]);
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(token));
  return `${token}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

/**
 * Valida a assinatura HMAC-SHA256 (quando presente) e retorna o token D1 de `sessions`.
 * Mantém compatibilidade retroativa com sessões já ativas antes da assinatura HMAC.
 */
export async function extractSessionToken(cookieValue, sessionSecret = "") {
  if (typeof cookieValue !== "string" || !cookieValue.trim()) return null;
  const trimmed = cookieValue.trim();

  if (trimmed.includes(".")) {
    const parts = trimmed.split(".");
    if (parts.length !== 2) return null;
    const [rawToken, sigB64] = parts;
    if (!rawToken || !sigB64) return null;

    const secret = String(sessionSecret || "").trim();
    if (secret.length < 16) return null;

    try {
      const sigBytes = base64UrlToBytes(sigB64);
      const key = await importHmacKey(secret, ["verify"]);
      const ok = await globalThis.crypto.subtle.verify(
        "HMAC",
        key,
        sigBytes,
        encoder.encode(rawToken),
      );
      return ok ? rawToken : null;
    } catch {
      return null;
    }
  }

  // Compatibilidade com cookies legados (token hex puro validado em D1 `sessions`).
  if (!/^[0-9a-f]{32,128}$/i.test(trimmed)) return null;
  return trimmed;
}

/**
 * Valor guardado em `sessions.token`: o hash SHA-256 (hex) do token do cookie.
 * Quem lê o banco não consegue montar um cookie válido a partir dele.
 */
export async function hashSessionToken(rawToken) {
  const token = String(rawToken ?? "").trim();
  if (!token) throw new Error("Token de sessão obrigatório.");
  return sha256Hex(token);
}

/**
 * Cria sessão persistida na tabela D1 `sessions` e devolve o valor do cookie HttpOnly
 * (idêntico entre Google OAuth e login por E-mail/Senha).
 */
export async function createD1Session(
  db,
  userId,
  { sessionSecret = "", ttlSeconds = SESSION_TTL_SECONDS, nowMs = Date.now() } = {},
) {
  await db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();

  const rawToken = generateSecureToken(32);
  const expiresAt = new Date(nowMs + ttlSeconds * 1000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19);

  // Só o hash SHA-256 vai para o D1; o token em si fica apenas no cookie HttpOnly.
  const tokenHash = await hashSessionToken(rawToken);
  await db
    .prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(tokenHash, userId, expiresAt)
    .run();

  const cookieValue = await signSessionCookieValue(rawToken, sessionSecret);
  return { rawToken, tokenHash, cookieValue, expiresAt };
}

export function getSessionCookieOptions({ secure = false, maxAge = SESSION_TTL_SECONDS } = {}) {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge,
    secure: Boolean(secure),
  };
}

export function isSecureRequest(request) {
  try {
    const forwardedProto = request?.headers?.get?.("x-forwarded-proto");
    if (forwardedProto) {
      return forwardedProto.split(",")[0].trim() === "https";
    }
    return new URL(request.url).protocol === "https:";
  } catch {
    return process.env.NODE_ENV === "production";
  }
}

export const DEFAULT_APP_ORIGIN = "https://flow.gumovibetech.com.br";

// Só aceita uma origem https:// limpa (sem caminho, query, usuário ou senha).
function normalizeTrustedOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if ((url.pathname && url.pathname !== "/") || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Origem pública e confiável para montar links enviados por e-mail
 * (convite e redefinição de senha). F-P0-2: NUNCA usa `Host`, `X-Forwarded-Host`
 * ou qualquer cabeçalho enviado pelo cliente — um host forjado transformaria
 * o link com token em um link para um domínio do atacante.
 * Ordem: `env.APP_ORIGIN` (https) → fallback estrito `https://flow.gumovibetech.com.br`.
 * O parâmetro `_request` é aceito apenas por compatibilidade e é ignorado.
 */
export function getRequestOrigin(_request, env = process.env) {
  return normalizeTrustedOrigin(env?.APP_ORIGIN) || DEFAULT_APP_ORIGIN;
}

/**
 * Origem dinâmica do Google OAuth: a mesma `new URL(request.url).origin` usada
 * em /api/auth/google para montar o `redirect_uri` (precisa ser idêntica na troca
 * do código). Usada só para redirecionamentos de navegação, nunca em e-mails.
 */
export function getOAuthRequestOrigin(request) {
  return new URL(request.url).origin;
}

export function getClientIp(request) {
  const cfIp = request?.headers?.get?.("cf-connecting-ip");
  if (cfIp && cfIp.trim()) return cfIp.trim().slice(0, 64);

  const forwarded = request?.headers?.get?.("x-forwarded-for");
  if (forwarded && forwarded.trim()) {
    return forwarded.split(",")[0].trim().slice(0, 64);
  }

  const realIp = request?.headers?.get?.("x-real-ip");
  if (realIp && realIp.trim()) return realIp.trim().slice(0, 64);

  return "unknown";
}
