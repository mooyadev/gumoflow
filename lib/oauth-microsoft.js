// Login com Microsoft (Entra ID / Outlook / Microsoft 365) via OAuth 2.0 + PKCE (S256).
// Núcleo testável sem Next.js: as rotas em app/api/auth/microsoft/* só ligam cookies e redirecionamentos.
// Mesmo padrão de segurança do Google OAuth: state em cookie HttpOnly, zero cadastro aberto
// (só e-mails já existentes e ativos) e sessão D1 com hash SHA-256 (createD1Session).
import { createD1Session } from "./auth-session-core.js";
import { generateSecureToken } from "./password.js";

export const MICROSOFT_AUTHORIZE_URL =
  "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
export const MICROSOFT_TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
export const MICROSOFT_USERINFO_URL = "https://graph.microsoft.com/oidc/userinfo";
export const MICROSOFT_GRAPH_ME_URL = "https://graph.microsoft.com/v1.0/me";
export const MICROSOFT_SCOPES = "openid profile email User.Read";
export const MICROSOFT_CALLBACK_PATH = "/api/auth/microsoft/callback";
export const MICROSOFT_STATE_COOKIE = "gumo_ms_oauth_state";
export const MICROSOFT_VERIFIER_COOKIE = "gumo_ms_oauth_verifier";
export const MICROSOFT_COOKIE_MAX_AGE = 600; // 10 minutos
export const MICROSOFT_FETCH_TIMEOUT_MS = 15000;

// Tenant fixo das contas pessoais Microsoft (Outlook.com, Hotmail, Live): e-mail sempre verificado.
export const MICROSOFT_CONSUMER_TENANT_ID = "9188040d-6c67-4c5b-b112-36a304b66dad";

export const MICROSOFT_LOGIN_ERRORS = {
  config: "/login?erro=microsoft_config",
  generic: "/login?erro=microsoft",
  noAccount: "/login?erro=microsoft_sem_conta",
};

function readEnv(env, key) {
  const value = env?.[key];
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

export function getMicrosoftConfig(env = process.env) {
  const clientId = readEnv(env, "MICROSOFT_CLIENT_ID");
  const clientSecret = readEnv(env, "MICROSOFT_CLIENT_SECRET");
  return { clientId, clientSecret, configured: Boolean(clientId && clientSecret) };
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToString(value) {
  const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** `code_challenge` S256 = base64url(sha256(code_verifier)), conforme RFC 7636. */
export async function computeCodeChallenge(codeVerifier) {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(codeVerifier)),
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Gera o par PKCE: verifier de 43 caracteres base64url (32 bytes aleatórios) + challenge S256. */
export async function createPkcePair() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const codeVerifier = bytesToBase64Url(bytes);
  const codeChallenge = await computeCodeChallenge(codeVerifier);
  return { codeVerifier, codeChallenge };
}

export function getMicrosoftRedirectUri(origin) {
  return `${origin}${MICROSOFT_CALLBACK_PATH}`;
}

/**
 * Início do fluxo (GET /api/auth/microsoft): monta a URL de autorização com `state` aleatório e PKCE.
 * Sem MICROSOFT_CLIENT_ID/MICROSOFT_CLIENT_SECRET devolve `{ ok: false }` com o erro amigável do /login.
 */
export async function buildMicrosoftAuthStart({ origin, env = process.env }) {
  const { clientId, configured } = getMicrosoftConfig(env);
  if (!configured) {
    return { ok: false, redirectPath: MICROSOFT_LOGIN_ERRORS.config };
  }

  const state = generateSecureToken(24);
  const { codeVerifier, codeChallenge } = await createPkcePair();

  const authUrl = new URL(MICROSOFT_AUTHORIZE_URL);
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("redirect_uri", getMicrosoftRedirectUri(origin));
  authUrl.searchParams.set("response_mode", "query");
  authUrl.searchParams.set("scope", MICROSOFT_SCOPES);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("prompt", "select_account");

  return { ok: true, authUrl: authUrl.toString(), state, codeVerifier, codeChallenge };
}

export function getMicrosoftCookieOptions({ secure = false } = {}) {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: MICROSOFT_COOKIE_MAX_AGE,
    secure: Boolean(secure),
  };
}

/** Comparação de `state` em tempo constante (mesmo comprimento obrigatório). */
export function isValidOAuthState(received, expected) {
  const a = String(received || "");
  const b = String(expected || "");
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const PKCE_VERIFIER_REGEX = /^[A-Za-z0-9._~-]{43,128}$/;

export function normalizeOAuthEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!email || email.length > 254) return "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "";
  // UPN de convidado B2B (ex.: ana_loja.com#EXT#@tenant.onmicrosoft.com) não é o e-mail real.
  if (email.includes("#ext#")) return "";
  return email;
}

function emailDomain(email) {
  const at = email.lastIndexOf("@");
  return at >= 0 ? email.slice(at + 1) : "";
}

/** Lê as claims do id_token recebido direto do endpoint de token (TLS), sem uso para autorização além do tenant. */
export function decodeIdTokenClaims(idToken) {
  try {
    const parts = String(idToken || "").split(".");
    if (parts.length < 2) return {};
    const claims = JSON.parse(base64UrlToString(parts[1]));
    return claims && typeof claims === "object" ? claims : {};
  } catch {
    return {};
  }
}

async function fetchJson(fetchImpl, url, init) {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(MICROSOFT_FETCH_TIMEOUT_MS) });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

/**
 * Descobre o e-mail verificado da conta Microsoft.
 * 1. `oidc/userinfo`: aceita a claim `email` só quando ela é confiável — conta pessoal (tenant de
 *    consumidor), `email_verified === true` ou `xms_edov === true` (domínio verificado pelo tenant).
 *    Em contas corporativas a claim `email` pode ser editada pelo admin do tenant (risco "nOAuth").
 * 2. Fallback `v1.0/me`: `userPrincipalName` (sempre num domínio verificado do tenant); `mail` só é
 *    usado quando está no mesmo domínio do UPN.
 */
export async function fetchMicrosoftVerifiedEmail({ accessToken, idToken = "", fetchImpl = globalThis.fetch }) {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const claims = decodeIdTokenClaims(idToken);

  try {
    const info = await fetchJson(fetchImpl, MICROSOFT_USERINFO_URL, { headers });
    const email = normalizeOAuthEmail(info?.email);
    const trusted =
      claims.tid === MICROSOFT_CONSUMER_TENANT_ID ||
      info?.email_verified === true ||
      claims.email_verified === true ||
      claims.xms_edov === true ||
      info?.xms_edov === true;
    if (email && trusted) return email;
  } catch {
    // Segue para o fallback do Microsoft Graph.
  }

  try {
    const me = await fetchJson(fetchImpl, MICROSOFT_GRAPH_ME_URL, { headers });
    const upn = normalizeOAuthEmail(me?.userPrincipalName);
    const mail = normalizeOAuthEmail(me?.mail);
    if (mail && upn && emailDomain(mail) === emailDomain(upn)) return mail;
    if (upn) return upn;
    if (mail && claims.tid === MICROSOFT_CONSUMER_TENANT_ID) return mail;
  } catch {
    // Sem e-mail verificado.
  }
  return "";
}

/**
 * Callback (GET /api/auth/microsoft/callback): valida state + code_verifier, troca o code,
 * obtém o e-mail verificado e cria a sessão D1 apenas para usuário existente e ativo.
 * Retorna `{ redirectPath, session? }`; a rota só aplica cookies e o redirecionamento.
 */
export async function handleMicrosoftCallback({
  db,
  env = process.env,
  origin,
  code,
  state,
  expectedState,
  codeVerifier,
  providerError = "",
  sessionSecret = "",
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
}) {
  const { clientId, clientSecret, configured } = getMicrosoftConfig(env);
  if (!configured) return { redirectPath: MICROSOFT_LOGIN_ERRORS.config };

  if (providerError) return { redirectPath: MICROSOFT_LOGIN_ERRORS.generic };

  if (
    !code ||
    !isValidOAuthState(state, expectedState) ||
    !PKCE_VERIFIER_REGEX.test(String(codeVerifier || ""))
  ) {
    return { redirectPath: MICROSOFT_LOGIN_ERRORS.generic };
  }

  try {
    const tokenData = await fetchJson(fetchImpl, MICROSOFT_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: getMicrosoftRedirectUri(origin),
        code_verifier: String(codeVerifier),
        scope: MICROSOFT_SCOPES,
      }).toString(),
    });

    if (!tokenData?.access_token) return { redirectPath: MICROSOFT_LOGIN_ERRORS.generic };

    const email = await fetchMicrosoftVerifiedEmail({
      accessToken: tokenData.access_token,
      idToken: tokenData.id_token,
      fetchImpl,
    });
    if (!email) return { redirectPath: MICROSOFT_LOGIN_ERRORS.generic };

    // Segurança B2B: zero cadastro aberto — só e-mails já cadastrados e ativos no D1.
    const user = await db
      .prepare("SELECT id, password_hash, auth_provider, active FROM users WHERE lower(email) = ?")
      .bind(email)
      .first();
    if (!user || user.active === 0 || user.active === false) {
      return { redirectPath: MICROSOFT_LOGIN_ERRORS.noAccount };
    }

    const hasPassword = Boolean(user.password_hash && String(user.password_hash).trim());
    const current = String(user.auth_provider || "password").toLowerCase();
    let nextProvider = current;
    if (hasPassword) nextProvider = "both";
    else if (current === "password") nextProvider = "microsoft";
    if (nextProvider !== current) {
      await db
        .prepare("UPDATE users SET auth_provider = ? WHERE id = ?")
        .bind(nextProvider, user.id)
        .run();
    }

    const session = await createD1Session(db, user.id, { sessionSecret, nowMs });
    return { redirectPath: "/pedidos", session, userId: user.id, email };
  } catch {
    return { redirectPath: MICROSOFT_LOGIN_ERRORS.generic };
  }
}
