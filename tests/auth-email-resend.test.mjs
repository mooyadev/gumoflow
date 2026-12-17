import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clearRateLimits,
  GENERIC_FORGOT_MESSAGE,
  GENERIC_LOGIN_ERROR,
  handleAuthInvite,
  handleEmailLogin,
  handleForgotPassword,
  handleResetPassword,
} from "../lib/auth-email.js";
import {
  extractSessionToken,
  signSessionCookieValue,
} from "../lib/auth-session-core.js";
import {
  buildInviteEmailTemplate,
  buildPasswordResetEmailTemplate,
  DEFAULT_RESEND_FROM,
  RESEND_API_URL,
  sendInviteEmail,
  sendPasswordResetEmail,
  sendResendEmail,
} from "../lib/email-resend.js";
import {
  constantTimeEqualStrings,
  generateSecureToken,
  hashPassword,
  PBKDF2_ITERATIONS,
  PBKDF2_SCHEME,
  sha256Hex,
  validatePasswordStrength,
  verifyPassword,
} from "../lib/password.js";

/**
 * Mock D1 em memória fiel às tabelas de autenticação do Gumô Flow.
 */
function createMockAuthDb() {
  const users = [];
  const companies = [{ id: 1, user_id: 1, name: "Empresa Matriz", archived_at: null }];
  const companyUsers = [];
  const sessions = [];
  const tokens = [];
  const rateLimits = new Map();
  let nextUserId = 1;
  let nextCompanyId = 2;

  function findUserByEmail(email) {
    const clean = String(email || "").trim().toLowerCase();
    return users.find((u) => u.email.toLowerCase() === clean) || null;
  }

  return {
    state: { users, companies, companyUsers, sessions, tokens, rateLimits },
    addUser({ name, email, password_hash = "", auth_provider = "password", active = 1, is_owner = 0 }) {
      const user = {
        id: nextUserId++,
        name,
        email: email.toLowerCase(),
        password_hash,
        auth_provider,
        password_updated_at: null,
        active,
        is_owner,
      };
      users.push(user);
      return user;
    },
    prepare(rawSql) {
      const sql = rawSql.replace(/\s+/g, " ").trim();
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          if (sql.startsWith("SELECT key, attempts, window_started_at, locked_until FROM auth_rate_limits")) {
            return rateLimits.get(bound[0]) || null;
          }
          if (sql.includes("FROM users WHERE lower(email) = ?")) {
            return findUserByEmail(bound[0]);
          }
          if (sql.includes("FROM users WHERE id = ?")) {
            return users.find((u) => String(u.id) === String(bound[0])) || null;
          }
          if (sql.includes("FROM password_reset_tokens WHERE token_hash = ?")) {
            return tokens.find((t) => t.token_hash === bound[0]) || null;
          }
          if (sql.includes("FROM companies WHERE id = ? AND archived_at IS NULL")) {
            return companies.find((c) => c.id === Number(bound[0]) && !c.archived_at) || null;
          }
          if (sql.includes("FROM companies WHERE id = ? AND user_id = ?")) {
            return companies.find((c) => c.id === Number(bound[0]) && c.user_id === Number(bound[1])) || null;
          }
          return null;
        },
        async run() {
          if (sql.startsWith("INSERT INTO auth_rate_limits")) {
            const [key, attempts, window_started_at, locked_until] = bound;
            rateLimits.set(key, { key, attempts, window_started_at, locked_until });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("DELETE FROM auth_rate_limits WHERE key = ?")) {
            const deleted = rateLimits.delete(bound[0]) ? 1 : 0;
            return { success: true, meta: { changes: deleted } };
          }
          if (sql.startsWith("DELETE FROM sessions WHERE expires_at")) {
            return { success: true, meta: { changes: 0 } };
          }
          if (sql.startsWith("DELETE FROM sessions WHERE user_id = ?")) {
            let removed = 0;
            for (let i = sessions.length - 1; i >= 0; i -= 1) {
              if (String(sessions[i].user_id) === String(bound[0])) {
                sessions.splice(i, 1);
                removed += 1;
              }
            }
            return { success: true, meta: { changes: removed } };
          }
          if (sql.startsWith("INSERT INTO sessions")) {
            const [token, user_id, expires_at] = bound;
            sessions.push({ token, user_id, expires_at });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL")) {
            const [usedAt, userId, purpose] = bound;
            let changes = 0;
            for (const row of tokens) {
              if (row.user_id === String(userId) && row.purpose === purpose && row.used_at === null) {
                row.used_at = usedAt;
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.startsWith("UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL")) {
            const [usedAt, id] = bound;
            const row = tokens.find((t) => t.id === id && t.used_at === null);
            if (!row) return { success: true, meta: { changes: 0 } };
            row.used_at = usedAt;
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL")) {
            const [usedAt, userId] = bound;
            let changes = 0;
            for (const row of tokens) {
              if (row.user_id === String(userId) && row.used_at === null) {
                row.used_at = usedAt;
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.startsWith("INSERT INTO password_reset_tokens")) {
            const [id, user_id, token_hash, purpose, expires_at, created_at] = bound;
            tokens.push({ id, user_id, token_hash, purpose, expires_at, used_at: null, created_at });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE users SET password_hash = ?, auth_provider = ?, password_updated_at = ? WHERE id = ?")) {
            const [password_hash, auth_provider, password_updated_at, id] = bound;
            const u = users.find((x) => String(x.id) === String(id));
            if (u) {
              u.password_hash = password_hash;
              u.auth_provider = auth_provider;
              u.password_updated_at = password_updated_at;
            }
            return { success: true, meta: { changes: u ? 1 : 0 } };
          }
          if (sql.startsWith("UPDATE users SET active = 1 WHERE id = ?")) {
            const u = users.find((x) => String(x.id) === String(bound[0]));
            if (u) u.active = 1;
            return { success: true, meta: { changes: u ? 1 : 0 } };
          }
          if (sql.startsWith("INSERT INTO users")) {
            const [name, email] = bound;
            users.push({
              id: nextUserId++,
              name,
              email: email.toLowerCase(),
              password_hash: "",
              auth_provider: "password",
              password_updated_at: null,
              active: 1,
              is_owner: 0,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("INSERT OR IGNORE INTO company_users")) {
            const [company_id, user_id] = bound;
            if (!companyUsers.some((m) => m.company_id === company_id && m.user_id === user_id)) {
              companyUsers.push({ company_id, user_id, role: "vendedor" });
            }
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("INSERT INTO companies")) {
            const [user_id, name] = bound;
            companies.push({ id: nextCompanyId++, user_id, name, archived_at: null });
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
}

test("PBKDF2-SHA256 gera formato oficial, verifica em tempo constante e rejeita senhas erradas/fracas", async () => {
  const hash1 = await hashPassword("GumoFlow2026");
  const hash2 = await hashPassword("GumoFlow2026");

  assert.notEqual(hash1, hash2, "Cada hash deve usar salt aleatório de 16 bytes");
  const parts = hash1.split("$");
  assert.equal(parts.length, 4);
  assert.equal(parts[0], PBKDF2_SCHEME);
  assert.equal(Number(parts[1]), PBKDF2_ITERATIONS);
  assert.equal(parts[2].length, 32, "Salt deve ter 16 bytes (32 chars hex)");
  assert.equal(parts[3].length, 64, "Hash SHA-256 deve ter 32 bytes (64 chars hex)");

  assert.equal(await verifyPassword("GumoFlow2026", hash1), true);
  assert.equal(await verifyPassword("SenhaErrada9", hash1), false);
  assert.equal(await verifyPassword("", hash1), false);
  assert.equal(await verifyPassword("GumoFlow2026", "formato_invalido"), false);

  assert.equal(constantTimeEqualStrings("abc123", "abc123"), true);
  assert.equal(constantTimeEqualStrings("abc123", "abc124"), false);

  // Validação de força de senha (mín. 8 chars, 1 letra, 1 número)
  assert.equal(validatePasswordStrength("Abc12345").valid, true);
  assert.equal(validatePasswordStrength("Curta1").valid, false);
  assert.equal(validatePasswordStrength("12345678").valid, false);
  assert.equal(validatePasswordStrength("abcdefgh").valid, false);
});

test("generateSecureToken (32 bytes) e sha256Hex produzem tokens seguros e determinísticos", async () => {
  const tokenA = generateSecureToken(32);
  const tokenB = generateSecureToken(32);
  assert.equal(tokenA.length, 64);
  assert.notEqual(tokenA, tokenB);

  const hashA1 = await sha256Hex(tokenA);
  const hashA2 = await sha256Hex(tokenA);
  assert.equal(hashA1.length, 64);
  assert.equal(hashA1, hashA2);
  assert.notEqual(hashA1, tokenA);
});

test("Assinatura HMAC-SHA256 de cookie de sessão valida e rejeita adulteração", async () => {
  const secret = "gumoflow-session-secret-test-key-32-bytes";
  const raw = generateSecureToken(32);
  const signed = await signSessionCookieValue(raw, secret);

  assert.ok(signed.includes("."));
  assert.equal(await extractSessionToken(signed, secret), raw);
  assert.equal(await extractSessionToken(`${signed}x`, secret), null);
  assert.equal(await extractSessionToken(signed, "outro-segredo-invalido-123456"), null);
});

test("POST /api/auth/login aplica rate limit após 5 falhas em 15 minutos (HTTP 429) e limpa após sucesso", async () => {
  const db = createMockAuthDb();
  const hash = await hashPassword("FlowPass123");
  db.addUser({ name: "Maria", email: "maria@loja.com.br", password_hash: hash });

  const secret = "gumoflow-session-secret-test-key-32-bytes";
  const baseTime = Date.parse("2026-12-17T12:00:00.000Z");

  // 5 falhas consecutivas devem retornar 401 genérico
  for (let i = 0; i < 5; i += 1) {
    const res = await handleEmailLogin(
      { db, email: "maria@loja.com.br", password: "WrongPassword1", clientIp: "198.51.100.10", sessionSecret: secret },
      { nowMs: baseTime + i * 1000 },
    );
    assert.equal(res.status, 401);
    assert.equal(res.body.error, GENERIC_LOGIN_ERROR);
  }

  // 6ª tentativa dentro da janela de 15 min deve retornar HTTP 429 mesmo com senha correta
  const locked = await handleEmailLogin(
    { db, email: "maria@loja.com.br", password: "FlowPass123", clientIp: "198.51.100.10", sessionSecret: secret },
    { nowMs: baseTime + 10_000 },
  );
  assert.equal(locked.status, 429);
  assert.ok(locked.retryAfterSec > 0);

  // Após expirar os 15 minutos, login com senha correta deve funcionar e emitir sessão
  const okRes = await handleEmailLogin(
    { db, email: "maria@loja.com.br", password: "FlowPass123", clientIp: "198.51.100.10", sessionSecret: secret },
    { nowMs: baseTime + 16 * 60 * 1000 },
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.ok, true);
  assert.ok(okRes.session?.cookieValue);
  assert.equal(await extractSessionToken(okRes.session.cookieValue, secret), okRes.session.rawToken);

  // Limpa qualquer estado residual
  await clearRateLimits(db, ["login:email:maria@loja.com.br", "login:ip:198.51.100.10"]);
});

test("Fluxo completo invite (48h) -> reset-password (uso único/expiração) -> login + disparo mockado Resend", async () => {
  const db = createMockAuthDb();
  const owner = db.addUser({ name: "Gustavo", email: "gustavo@gumovibetech.com.br", is_owner: 1 });
  const baseTime = Date.parse("2026-12-17T14:00:00.000Z");

  // Usuário comum sem permissão recebe 403
  const forbidden = await handleAuthInvite({
    db,
    actor: { id: 99, isOwner: false },
    email: "novo@cliente.com.br",
    canManageTargetCompany: false,
    origin: "https://flow.gumovibetech.com.br",
  });
  assert.equal(forbidden.status, 403);

  // Mock da API do Resend capturando payload enviado
  const resendCalls = [];
  const mockFetch = async (url, init) => {
    resendCalls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: "re_mock_invite_1" }), { status: 200 });
  };

  const inviteRes = await handleAuthInvite(
    {
      db,
      actor: owner,
      email: "novo@cliente.com.br",
      name: "Carlos Silva",
      companyId: 1,
      origin: "https://flow.gumovibetech.com.br",
      env: { RESEND_API_KEY: "re_test_key_123" },
      fetchImpl: mockFetch,
    },
    { nowMs: baseTime },
  );

  assert.equal(inviteRes.status, 200);
  assert.equal(inviteRes.body.ok, true);
  assert.equal(inviteRes.body.emailSent, true);
  assert.equal(resendCalls.length, 1);
  assert.equal(resendCalls[0].url, RESEND_API_URL);
  assert.equal(resendCalls[0].init.headers.Authorization, "Bearer re_test_key_123");
  assert.equal(resendCalls[0].body.from, DEFAULT_RESEND_FROM);
  assert.deepEqual(resendCalls[0].body.to, ["novo@cliente.com.br"]);
  assert.ok(resendCalls[0].body.html.includes("#09090F"));
  assert.ok(resendCalls[0].body.html.includes("#2563EB"));

  // Extrai token do link enviado no e-mail e garante que no D1 só existe o hash SHA-256
  const match = resendCalls[0].body.text.match(/\/redefinir-senha\?token=([0-9a-f]+)/);
  assert.ok(match, "Link de convite deve conter token hex");
  const inviteToken = match[1];
  const storedTokenRow = db.state.tokens[0];
  assert.notEqual(storedTokenRow.token_hash, inviteToken);
  assert.equal(storedTokenRow.token_hash, await sha256Hex(inviteToken));
  assert.equal(storedTokenRow.purpose, "invite");
  assert.equal(Date.parse(storedTokenRow.expires_at) - baseTime, 48 * 60 * 60 * 1000);

  // Senha fraca deve ser rejeitada (sem consumir o token)
  const weakReset = await handleResetPassword(
    { db, token: inviteToken, password: "onlyletters" },
    { nowMs: baseTime + 5000 },
  );
  assert.equal(weakReset.status, 400);
  assert.equal(storedTokenRow.used_at, null);

  // Token expirado (>48h) deve ser rejeitado
  const expiredReset = await handleResetPassword(
    { db, token: inviteToken, password: "NovaSenha123" },
    { nowMs: baseTime + 49 * 60 * 60 * 1000 },
  );
  assert.equal(expiredReset.status, 400);

  // Redefinição válida dentro do prazo
  const okReset = await handleResetPassword(
    { db, token: inviteToken, password: "NovaSenha123" },
    { nowMs: baseTime + 10_000 },
  );
  assert.equal(okReset.status, 200);
  assert.ok(storedTokenRow.used_at, "Token deve ser marcado como usado");

  // Reuso do mesmo token deve falhar (uso único)
  const replayReset = await handleResetPassword(
    { db, token: inviteToken, password: "OutraSenha456" },
    { nowMs: baseTime + 20_000 },
  );
  assert.equal(replayReset.status, 400);

  // Login agora funciona com a nova senha
  const loginRes = await handleEmailLogin(
    { db, email: "novo@cliente.com.br", password: "NovaSenha123" },
    { nowMs: baseTime + 30_000 },
  );
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.user.email, "novo@cliente.com.br");
});

test("POST /api/auth/forgot-password responde sempre HTTP 200 neutro, invalida tokens antigos e envia e-mail 1h", async () => {
  const db = createMockAuthDb();
  const user = db.addUser({
    name: "Ana",
    email: "ana@empresa.com.br",
    password_hash: await hashPassword("Inicial123"),
    auth_provider: "google",
  });
  const baseTime = Date.parse("2026-12-17T15:00:00.000Z");

  // E-mail inexistente também retorna HTTP 200 neutro sem disparar Resend
  let called = 0;
  const unknownRes = await handleForgotPassword(
    {
      db,
      email: "inexistente@empresa.com.br",
      origin: "https://flow.gumovibetech.com.br",
      env: { RESEND_API_KEY: "re_test_key" },
      fetchImpl: async () => {
        called += 1;
        return new Response(JSON.stringify({ id: "x" }), { status: 200 });
      },
    },
    { nowMs: baseTime },
  );
  assert.equal(unknownRes.status, 200);
  assert.equal(unknownRes.body.message, GENERIC_FORGOT_MESSAGE);
  assert.equal(called, 0);

  // Dois pedidos para usuário real: o 2º deve invalidar o token do 1º
  const sentUrls = [];
  const captureFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const m = body.text.match(/\/redefinir-senha\?token=([0-9a-f]+)/);
    if (m) sentUrls.push(m[1]);
    return new Response(JSON.stringify({ id: `re_${sentUrls.length}` }), { status: 200 });
  };

  const first = await handleForgotPassword(
    {
      db,
      email: user.email,
      origin: "https://flow.gumovibetech.com.br",
      env: { RESEND_API_KEY: "re_test_key" },
      fetchImpl: captureFetch,
    },
    { nowMs: baseTime + 1000 },
  );
  const second = await handleForgotPassword(
    {
      db,
      email: user.email,
      origin: "https://flow.gumovibetech.com.br",
      env: { RESEND_API_KEY: "re_test_key" },
      fetchImpl: captureFetch,
    },
    { nowMs: baseTime + 2000 },
  );

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(sentUrls.length, 2);

  // Primeiro token foi invalidado pelo segundo
  const firstAttempt = await handleResetPassword(
    { db, token: sentUrls[0], password: "NovaSenha999" },
    { nowMs: baseTime + 3000 },
  );
  assert.equal(firstAttempt.status, 400);

  // Segundo token funciona e promove auth_provider de 'google' para 'both'
  const secondAttempt = await handleResetPassword(
    { db, token: sentUrls[1], password: "NovaSenha999" },
    { nowMs: baseTime + 4000 },
  );
  assert.equal(secondAttempt.status, 200);
  assert.equal(user.auth_provider, "both");
});

test("Helper Resend trata ausência de RESEND_API_KEY sem derrubar servidor e gera templates v2.7", async () => {
  const skipped = await sendResendEmail(
    { to: "teste@empresa.com.br", subject: "Teste", html: "<p>Oi</p>", text: "Oi" },
    { env: {} },
  );
  assert.equal(skipped.ok, false);
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, "resend_not_configured");

  const inviteTpl = buildInviteEmailTemplate({
    name: "João",
    companyName: "Loja X",
    actionUrl: "https://flow.gumovibetech.com.br/redefinir-senha?token=abc",
  });
  assert.ok(inviteTpl.html.includes("#09090F"));
  assert.ok(inviteTpl.html.includes("#2563EB"));
  assert.ok(inviteTpl.html.includes("48 horas"));

  const resetTpl = buildPasswordResetEmailTemplate({
    name: "João",
    actionUrl: "https://flow.gumovibetech.com.br/redefinir-senha?token=def",
  });
  assert.ok(resetTpl.html.includes("#09090F"));
  assert.ok(resetTpl.html.includes("#2563EB"));
  assert.ok(resetTpl.html.includes("1 hora"));

  // Disparo mockado com erro 500 da API Resend também não lança exceção
  const apiError = await sendPasswordResetEmail(
    { to: "joao@empresa.com.br", name: "João", actionUrl: "https://flow.gumovibetech.com.br/redefinir-senha?token=def" },
    {
      env: { RESEND_API_KEY: "re_err" },
      fetchImpl: async () => new Response(JSON.stringify({ message: "Rate limit" }), { status: 429 }),
    },
  );
  assert.equal(apiError.ok, false);
  assert.equal(apiError.status, 429);

  // Disparo mockado de convite bem-sucedido
  const okInvite = await sendInviteEmail(
    { to: "joao@empresa.com.br", name: "João", companyName: "Loja X", actionUrl: "https://flow.gumovibetech.com.br/redefinir-senha?token=abc" },
    {
      env: { RESEND_API_KEY: "re_ok" },
      fetchImpl: async () => new Response(JSON.stringify({ id: "email_99" }), { status: 200 }),
    },
  );
  assert.equal(okInvite.ok, true);
  assert.equal(okInvite.id, "email_99");
});

test("Service Worker exclui /api/*, /login, /esqueci-senha e /redefinir-senha e tela de login não possui cadastro público", () => {
  const swSrc = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.ok(swSrc.includes('"/api/"'));
  assert.ok(swSrc.includes('"/login"'));
  assert.ok(swSrc.includes('"/esqueci-senha"'));
  assert.ok(swSrc.includes('"/redefinir-senha"'));

  const loginClient = readFileSync(new URL("../app/login/login-client.js", import.meta.url), "utf8");
  assert.ok(loginClient.includes("Acesso exclusivo para empresas convidadas pela Gumô Vibe Tech"));
  assert.equal(/criar conta gr[aá]tis/i.test(loginClient), false);
});
