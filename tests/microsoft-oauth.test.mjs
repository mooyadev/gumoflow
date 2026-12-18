// Login com Microsoft OAuth 2.0 (v1.7.0): início do fluxo (state + PKCE S256), state inválido,
// e-mail não convidado e login com sessão D1 gravada como hash SHA-256.
// Usa SQLite real (node:sqlite) num adaptador no formato da API do D1.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema } from "../lib/db.js";
import { extractSessionToken, hashSessionToken } from "../lib/auth-session-core.js";
import { sha256Hex } from "../lib/password.js";
import {
  buildMicrosoftAuthStart,
  computeCodeChallenge,
  fetchMicrosoftVerifiedEmail,
  getMicrosoftCookieOptions,
  handleMicrosoftCallback,
  isValidOAuthState,
  MICROSOFT_AUTHORIZE_URL,
  MICROSOFT_CONSUMER_TENANT_ID,
  MICROSOFT_GRAPH_ME_URL,
  MICROSOFT_LOGIN_ERRORS,
  MICROSOFT_TOKEN_URL,
  MICROSOFT_USERINFO_URL,
} from "../lib/oauth-microsoft.js";

const ORIGIN = "https://flow.gumovibetech.com.br";
const ENV = { MICROSOFT_CLIENT_ID: "cliente-ms-teste", MICROSOFT_CLIENT_SECRET: "segredo-ms-teste" };
const SESSION_SECRET = "segredo-de-sessao-com-32-caracteres!!";

function createD1(sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })) {
  function prepare(sql) {
    let params = [];
    const stmt = {
      bind(...values) {
        params = values.map((v) => (typeof v === "boolean" ? Number(v) : v));
        return stmt;
      },
      async first() {
        return sqlite.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
      },
      runSync() {
        return sqlite.prepare(sql).run(...params);
      },
    };
    return stmt;
  }
  return {
    sqlite,
    prepare,
    async exec(text) {
      for (const line of String(text).split("\n")) if (line.trim()) sqlite.exec(line);
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s.runSync());
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

function insertUser(db, { email, active = 1, passwordHash = "", provider = "password" }) {
  const info = db.sqlite
    .prepare("INSERT INTO users (name, email, password_hash, auth_provider, active) VALUES (?, ?, ?, ?, ?)")
    .run("Pessoa Teste", email, passwordHash, provider, active);
  return Number(info.lastInsertRowid);
}

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}

function fakeIdToken(claims) {
  return `${b64url({ alg: "none" })}.${b64url(claims)}.assinatura`;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** fetch falso do Microsoft Entra ID / Graph, registrando cada chamada. */
function createFakeMicrosoft({ userinfo, me, token, tokenStatus = 200, userinfoStatus = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    assert.ok(init.signal instanceof AbortSignal, `chamada sem AbortSignal: ${url}`);
    if (String(url) === MICROSOFT_TOKEN_URL) {
      return jsonResponse(
        token ?? {
          access_token: "token-de-acesso",
          id_token: fakeIdToken({ tid: "tenant-empresa-123" }),
        },
        tokenStatus,
      );
    }
    if (String(url) === MICROSOFT_USERINFO_URL) return jsonResponse(userinfo ?? {}, userinfoStatus);
    if (String(url) === MICROSOFT_GRAPH_ME_URL) return jsonResponse(me ?? {}, me ? 200 : 404);
    throw new Error(`URL inesperada: ${url}`);
  };
  return { fetchImpl, calls };
}

async function startFlow() {
  const start = await buildMicrosoftAuthStart({ origin: ORIGIN, env: ENV });
  assert.equal(start.ok, true);
  return start;
}

// ---------------------------------------------------------------------------
// 1. Início do fluxo: state + PKCE S256
// ---------------------------------------------------------------------------
test("início do fluxo Microsoft: URL de autorização com state aleatório e PKCE S256", async () => {
  const start = await startFlow();
  const url = new URL(start.authUrl);

  assert.equal(`${url.origin}${url.pathname}`, MICROSOFT_AUTHORIZE_URL);
  assert.equal(url.searchParams.get("client_id"), "cliente-ms-teste");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("redirect_uri"), `${ORIGIN}/api/auth/microsoft/callback`);
  assert.equal(url.searchParams.get("scope"), "openid profile email User.Read");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("state"), start.state);
  assert.match(start.state, /^[0-9a-f]{48}$/);
  assert.match(start.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(url.searchParams.get("code_challenge"), await computeCodeChallenge(start.codeVerifier));
  // O verifier nunca vai na URL; só no cookie HttpOnly.
  assert.ok(!start.authUrl.includes(start.codeVerifier));
  assert.ok(!url.searchParams.has("client_secret"));

  // Conferência independente com node:crypto: challenge = base64url(sha256(verifier)).
  assert.equal(
    await computeCodeChallenge(start.codeVerifier),
    createHash("sha256").update(start.codeVerifier).digest("base64url"),
  );

  const other = await startFlow();
  assert.notEqual(other.state, start.state);
  assert.notEqual(other.codeVerifier, start.codeVerifier);

  const cookie = getMicrosoftCookieOptions({ secure: true });
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.equal(cookie.secure, true);
  assert.equal(cookie.maxAge, 600);
});

test("sem MICROSOFT_CLIENT_ID/SECRET: erro amigável no /login, sem derrubar o app", async () => {
  const start = await buildMicrosoftAuthStart({ origin: ORIGIN, env: { MICROSOFT_CLIENT_ID: "só-id" } });
  assert.deepEqual(start, { ok: false, redirectPath: "/login?erro=microsoft_config" });

  const { fetchImpl, calls } = createFakeMicrosoft();
  const result = await handleMicrosoftCallback({
    db: null,
    env: {},
    origin: ORIGIN,
    code: "abc",
    state: "x",
    expectedState: "x",
    codeVerifier: "v".repeat(43),
    fetchImpl,
  });
  assert.equal(result.redirectPath, MICROSOFT_LOGIN_ERRORS.config);
  assert.equal(calls.length, 0);

  const loginClient = readFileSync(new URL("../app/login/login-client.js", import.meta.url), "utf8");
  assert.match(loginClient, /microsoft_config:/);
  assert.match(loginClient, /microsoft_sem_conta:/);
  assert.match(loginClient, /Continuar com Microsoft/);
});

// ---------------------------------------------------------------------------
// 2. state inválido / PKCE ausente
// ---------------------------------------------------------------------------
test("callback Microsoft recusa state inválido, ausente ou code_verifier ausente sem chamar a Microsoft", async () => {
  const db = await freshDb();
  insertUser(db, { email: "ana@loja.com.br" });
  const start = await startFlow();

  const cases = [
    { state: "state-forjado", expectedState: start.state, codeVerifier: start.codeVerifier },
    { state: start.state, expectedState: undefined, codeVerifier: start.codeVerifier },
    { state: null, expectedState: start.state, codeVerifier: start.codeVerifier },
    { state: start.state, expectedState: start.state, codeVerifier: undefined },
    { state: start.state, expectedState: start.state, codeVerifier: "curto" },
  ];

  for (const c of cases) {
    const { fetchImpl, calls } = createFakeMicrosoft();
    const result = await handleMicrosoftCallback({
      db,
      env: ENV,
      origin: ORIGIN,
      code: "codigo",
      ...c,
      fetchImpl,
    });
    assert.equal(result.redirectPath, "/login?erro=microsoft");
    assert.equal(result.session, undefined);
    assert.equal(calls.length, 0, "não troca o code com state/PKCE inválido");
  }

  // Usuário cancelou na Microsoft (?error=access_denied).
  const { fetchImpl } = createFakeMicrosoft();
  const cancelled = await handleMicrosoftCallback({
    db,
    env: ENV,
    origin: ORIGIN,
    code: null,
    state: start.state,
    expectedState: start.state,
    codeVerifier: start.codeVerifier,
    providerError: "access_denied",
    fetchImpl,
  });
  assert.equal(cancelled.redirectPath, "/login?erro=microsoft");

  assert.equal(isValidOAuthState("abc", "abc"), true);
  assert.equal(isValidOAuthState("abc", "abd"), false);
  assert.equal(isValidOAuthState("", ""), false);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
});

// ---------------------------------------------------------------------------
// 3. Zero cadastro aberto
// ---------------------------------------------------------------------------
test("callback Microsoft recusa e-mail não convidado ou inativo (mesma mensagem do Google)", async () => {
  const db = await freshDb();
  insertUser(db, { email: "inativo@loja.com.br", active: 0 });
  const usersBefore = db.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n;

  for (const email of ["estranho@outra.com.br", "inativo@loja.com.br"]) {
    const start = await startFlow();
    const { fetchImpl } = createFakeMicrosoft({ me: { userPrincipalName: email, mail: email } });
    const result = await handleMicrosoftCallback({
      db,
      env: ENV,
      origin: ORIGIN,
      code: "codigo",
      state: start.state,
      expectedState: start.state,
      codeVerifier: start.codeVerifier,
      fetchImpl,
    });
    assert.equal(result.redirectPath, "/login?erro=microsoft_sem_conta");
    assert.equal(result.session, undefined);
  }

  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, usersBefore, "nunca cria usuário");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);

  const loginClient = readFileSync(new URL("../app/login/login-client.js", import.meta.url), "utf8");
  assert.match(loginClient, /Esta conta Microsoft ainda não tem acesso cadastrado\. Peça um convite ao administrador ou entre com e-mail e senha\./);
});

// ---------------------------------------------------------------------------
// 4. Login bem-sucedido: sessão D1 com hash SHA-256
// ---------------------------------------------------------------------------
test("login Microsoft bem-sucedido cria sessão D1 gravando só o hash SHA-256 do token", async () => {
  const db = await freshDb();
  const userId = insertUser(db, { email: "ana@loja.com.br" });
  const start = await startFlow();
  const { fetchImpl, calls } = createFakeMicrosoft({
    token: {
      access_token: "token-de-acesso",
      id_token: fakeIdToken({ tid: MICROSOFT_CONSUMER_TENANT_ID }),
    },
    userinfo: { sub: "x", email: "  Ana@Loja.com.br " },
  });

  const result = await handleMicrosoftCallback({
    db,
    env: ENV,
    origin: ORIGIN,
    code: "codigo-autorizacao",
    state: start.state,
    expectedState: start.state,
    codeVerifier: start.codeVerifier,
    sessionSecret: SESSION_SECRET,
    fetchImpl,
  });

  assert.equal(result.redirectPath, "/pedidos");
  assert.equal(result.userId, userId);
  assert.equal(result.email, "ana@loja.com.br");

  // Troca do code com client_secret, code_verifier e o mesmo redirect_uri.
  const tokenCall = calls.find((c) => c.url === MICROSOFT_TOKEN_URL);
  const body = new URLSearchParams(tokenCall.init.body);
  assert.equal(tokenCall.init.method, "POST");
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code"), "codigo-autorizacao");
  assert.equal(body.get("client_secret"), "segredo-ms-teste");
  assert.equal(body.get("code_verifier"), start.codeVerifier);
  assert.equal(body.get("redirect_uri"), `${ORIGIN}/api/auth/microsoft/callback`);
  const userinfoCall = calls.find((c) => c.url === MICROSOFT_USERINFO_URL);
  assert.equal(userinfoCall.init.headers.Authorization, "Bearer token-de-acesso");

  // Sessão: o D1 guarda só sha256(token); o cookie traz o token assinado (HMAC).
  const rows = db.sqlite.prepare("SELECT token, user_id FROM sessions").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, userId);
  assert.equal(rows[0].token, await sha256Hex(result.session.rawToken));
  assert.equal(rows[0].token, await hashSessionToken(result.session.rawToken));
  assert.notEqual(rows[0].token, result.session.rawToken);
  assert.ok(!result.session.cookieValue.includes(rows[0].token));
  assert.equal(await extractSessionToken(result.session.cookieValue, SESSION_SECRET), result.session.rawToken);

  const provider = db.sqlite.prepare("SELECT auth_provider FROM users WHERE id = ?").get(userId).auth_provider;
  assert.equal(provider, "microsoft");
});

test("conta corporativa: e-mail do userinfo sem verificação cai no fallback /me (UPN), com timeout", async () => {
  const db = await freshDb();
  const userId = insertUser(db, { email: "bia@loja.com.br", passwordHash: "pbkdf2_sha256$x" });
  const start = await startFlow();
  const { fetchImpl, calls } = createFakeMicrosoft({
    // E-mail editável pelo admin do tenant: não é confiável sozinho (risco "nOAuth").
    userinfo: { email: "vitima@outra-empresa.com.br" },
    me: { userPrincipalName: "Bia@Loja.com.br", mail: "contato@dominio-qualquer.com" },
  });

  const result = await handleMicrosoftCallback({
    db,
    env: ENV,
    origin: ORIGIN,
    code: "codigo",
    state: start.state,
    expectedState: start.state,
    codeVerifier: start.codeVerifier,
    fetchImpl,
  });

  assert.equal(result.redirectPath, "/pedidos");
  assert.equal(result.email, "bia@loja.com.br");
  assert.ok(calls.some((c) => c.url === MICROSOFT_GRAPH_ME_URL));
  assert.equal(
    db.sqlite.prepare("SELECT auth_provider FROM users WHERE id = ?").get(userId).auth_provider,
    "both",
  );
});

test("fallback /me: usa mail do mesmo domínio do UPN e ignora UPN de convidado #EXT#", async () => {
  const sameDomain = createFakeMicrosoft({
    userinfoStatus: 500,
    me: { userPrincipalName: "c.souza@loja.com.br", mail: "carla@loja.com.br" },
  });
  assert.equal(
    await fetchMicrosoftVerifiedEmail({ accessToken: "t", fetchImpl: sameDomain.fetchImpl }),
    "carla@loja.com.br",
  );

  const guest = createFakeMicrosoft({
    me: { userPrincipalName: "ana_loja.com.br#EXT#@tenant.onmicrosoft.com", mail: "ana@loja.com.br" },
  });
  assert.equal(await fetchMicrosoftVerifiedEmail({ accessToken: "t", fetchImpl: guest.fetchImpl }), "");

  const verified = createFakeMicrosoft({ userinfo: { email: "dani@loja.com.br", email_verified: true } });
  assert.equal(
    await fetchMicrosoftVerifiedEmail({ accessToken: "t", fetchImpl: verified.fetchImpl }),
    "dani@loja.com.br",
  );
});

test("falha na troca do code redireciona com erro genérico sem criar sessão", async () => {
  const db = await freshDb();
  insertUser(db, { email: "ana@loja.com.br" });
  const start = await startFlow();
  const { fetchImpl } = createFakeMicrosoft({ tokenStatus: 400, token: { error: "invalid_grant" } });
  const result = await handleMicrosoftCallback({
    db,
    env: ENV,
    origin: ORIGIN,
    code: "codigo",
    state: start.state,
    expectedState: start.state,
    codeVerifier: start.codeVerifier,
    fetchImpl,
  });
  assert.equal(result.redirectPath, "/login?erro=microsoft");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
});
