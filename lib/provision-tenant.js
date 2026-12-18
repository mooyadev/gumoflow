// Endpoint interno de provisionamento 1-clique (Gumô Núcleo -> Gumô Flow).
//
// Espelha o contrato do Gumô Bid (`worker/provision.js`):
// - `Authorization: Bearer <token>` comparado em tempo constante. O token é
//   FLOW_PROVISION_TOKEN quando configurado (override só para esta rota) ou,
//   senão, NUCLEO_SYNC_TOKEN. Sem nenhum dos dois: HTTP 503. Token errado: 401.
// - Idempotente: o mesmo e-mail do responsável (ou o mesmo CNPJ) devolve a mesma
//   empresa, sem duplicar nada e sem tocar na senha de quem já existe.
// - Cria empresa + login do responsável como dono, com senha vazia
//   (`password_hash = ''`: o esquema antigo do Flow tem NOT NULL nessa coluna e o
//   login por senha recusa hash vazio), e envia o e-mail de boas-vindas via Resend
//   com link de criação de senha (48 h), só para quem ainda não tem senha.
// - Devolve o `company_id` real do Flow (também como `tenantId`).
//
// Payload: { tenantName, ownerEmail, ownerName?, cnpj?, sendInviteEmail?, ai_monthly_limit? }
// `ai_monthly_limit` (opcional; aliases `aiMonthlyLimit` e `messagesLimit`) grava a
// cota mensal da Gumô IA da empresa. Ausente: mantém a atual (sem cota própria, o
// Flow usa GUMO_IA_MONTHLY_LIMIT). Inválido: 400.

import {
  INVITE_TOKEN_TTL_MS,
  isValidEmail,
  issuePasswordActionToken,
  normalizeEmail,
} from "./auth-email.js";
import { sendInviteEmail } from "./email-resend.js";
import { constantTimeEqual, extractBearerToken } from "./internal-ai-usage.js";

export const FLOW_PUBLIC_URL = "https://flow.gumovibetech.com.br";
export const MAX_PROVISION_AI_LIMIT = 100_000;

function readSecret(env, name) {
  const value = env?.[name];
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Token esperado: FLOW_PROVISION_TOKEN (override) ou NUCLEO_SYNC_TOKEN. */
export function resolveProvisionToken(env) {
  return readSecret(env, "FLOW_PROVISION_TOKEN") || readSecret(env, "NUCLEO_SYNC_TOKEN");
}

export function normalizeCnpjDigits(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 14 || digits.length === 11 ? digits : "";
}

const INVALID_LIMIT = Symbol("invalid-limit");

/**
 * Cota mensal de IA da empresa. `null` = não informada (mantém a atual);
 * INVALID_LIMIT = informada, mas não é um inteiro positivo.
 */
function parseAiMonthlyLimit(value) {
  if (value === undefined || value === null || value === "") return null;
  const limit = Number(value);
  if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit <= 0) return INVALID_LIMIT;
  return Math.min(limit, MAX_PROVISION_AI_LIMIT);
}

/** `ai_monthly_limit` (contrato do Núcleo) com aliases `aiMonthlyLimit` e `messagesLimit`. */
function readAiMonthlyLimit(payload) {
  for (const key of ["ai_monthly_limit", "aiMonthlyLimit", "messagesLimit"]) {
    if (payload?.[key] !== undefined && payload?.[key] !== null && payload?.[key] !== "") {
      return parseAiMonthlyLimit(payload[key]);
    }
  }
  return null;
}

function hasPassword(user) {
  return Boolean(user?.password_hash && String(user.password_hash).trim().length > 0);
}

async function findUserByEmail(db, email) {
  return db
    .prepare("SELECT id, name, email, password_hash, active FROM users WHERE lower(email) = ?")
    .bind(email)
    .first();
}

async function findOwnedCompany(db, userId) {
  return db
    .prepare(
      "SELECT id, name, cnpj FROM companies WHERE user_id = ? AND archived_at IS NULL ORDER BY id LIMIT 1",
    )
    .bind(userId)
    .first();
}

async function findCompanyByCnpj(db, cnpjDigits) {
  if (!cnpjDigits) return null;
  return db
    .prepare("SELECT id, user_id, name, cnpj FROM companies WHERE cnpj = ? AND archived_at IS NULL ORDER BY id LIMIT 1")
    .bind(cnpjDigits)
    .first();
}

async function hasActiveInvite(db, userId, nowIso) {
  const row = await db
    .prepare(
      `SELECT id FROM password_reset_tokens
        WHERE user_id = ? AND purpose = 'invite' AND used_at IS NULL AND expires_at > ?
        LIMIT 1`,
    )
    .bind(String(userId), nowIso)
    .first();
  return Boolean(row);
}

/**
 * Handler core testável. Retorna `{ status, body }`.
 */
export async function handleProvisionTenant(
  request,
  { db = null, env = {}, fetchImpl = globalThis.fetch, nowMs = Date.now(), publicUrl = FLOW_PUBLIC_URL } = {},
) {
  const expectedToken = resolveProvisionToken(env);
  if (!expectedToken) {
    return {
      status: 503,
      body: {
        error:
          "Token de provisionamento não configurado neste ambiente do Gumô Flow (FLOW_PROVISION_TOKEN ou NUCLEO_SYNC_TOKEN).",
      },
    };
  }

  const provided = extractBearerToken(request?.headers?.get?.("authorization") || "");
  if (!provided || !constantTimeEqual(provided, expectedToken)) {
    return { status: 401, body: { error: "Token de sincronização ausente ou inválido." } };
  }

  if (!db || typeof db.prepare !== "function") {
    return { status: 503, body: { error: "Banco D1 não configurado neste ambiente." } };
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return { status: 400, body: { error: "Corpo JSON inválido." } };
  }

  const tenantName = String(payload?.tenantName ?? "").trim().slice(0, 80);
  const ownerEmail = normalizeEmail(payload?.ownerEmail);
  const ownerName = String(payload?.ownerName ?? "").trim().slice(0, 80) || tenantName;
  const cnpjDigits = normalizeCnpjDigits(payload?.cnpj);
  const sendInvite = payload?.sendInviteEmail !== false;
  const aiMonthlyLimit = readAiMonthlyLimit(payload);

  if (!tenantName) {
    return { status: 400, body: { error: "Informe o nome da empresa (tenantName)." } };
  }
  if (!ownerEmail || !isValidEmail(ownerEmail)) {
    return { status: 400, body: { error: "Informe um e-mail válido para o responsável (ownerEmail)." } };
  }
  if (aiMonthlyLimit === INVALID_LIMIT) {
    return {
      status: 400,
      body: { error: "ai_monthly_limit deve ser um número inteiro maior que zero (mensagens por mês)." },
    };
  }

  const nowIso = new Date(nowMs).toISOString();

  // 1. Usuário pelo e-mail (nunca altera senha, nome ou status de quem já existe).
  let owner = await findUserByEmail(db, ownerEmail);
  const userExisted = Boolean(owner);
  if (owner && Number(owner.active) === 0) {
    return {
      status: 409,
      body: { error: "Este e-mail pertence a um login desativado no Gumô Flow. Reative-o manualmente." },
    };
  }

  // 2. Empresa: a própria do responsável, ou a mesma de outro provisionamento pelo CNPJ.
  let company = owner ? await findOwnedCompany(db, owner.id) : null;
  if (!company) company = await findCompanyByCnpj(db, cnpjDigits);
  const companyExisted = Boolean(company);

  if (!owner) {
    await db
      .prepare(
        "INSERT INTO users (name, email, password_hash, auth_provider, active) VALUES (?, ?, '', 'password', 1)",
      )
      .bind(ownerName, ownerEmail)
      .run();
    owner = await findUserByEmail(db, ownerEmail);
    if (!owner) {
      return { status: 500, body: { error: "Não foi possível criar o login do responsável." } };
    }
  }

  if (!company) {
    await db
      .prepare("INSERT INTO companies (user_id, name, cnpj) VALUES (?, ?, ?)")
      .bind(owner.id, tenantName, cnpjDigits || null)
      .run();
    company = await findOwnedCompany(db, owner.id);
    if (!company) {
      return { status: 500, body: { error: "Não foi possível criar a empresa." } };
    }
  } else if (Number(company.user_id ?? owner.id) !== Number(owner.id)) {
    // Mesmo CNPJ, outro responsável: entra como dono adicional da empresa existente.
    await db
      .prepare("INSERT OR IGNORE INTO company_users (company_id, user_id, role) VALUES (?, ?, 'dono')")
      .bind(company.id, owner.id)
      .run();
  }

  // CNPJ e cota de IA só preenchem/atualizam o que veio no payload.
  if (cnpjDigits && !company.cnpj) {
    await db.prepare("UPDATE companies SET cnpj = ? WHERE id = ? AND cnpj IS NULL").bind(cnpjDigits, company.id).run();
  }
  if (aiMonthlyLimit !== null) {
    await db
      .prepare("UPDATE companies SET ai_monthly_limit = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(aiMonthlyLimit, company.id)
      .run();
  }
  const savedLimit = await db.prepare("SELECT ai_monthly_limit FROM companies WHERE id = ?").bind(company.id).first();
  const effectiveLimit = Number(savedLimit?.ai_monthly_limit) > 0 ? Number(savedLimit.ai_monthly_limit) : null;

  // 3. Convite (48 h) só para quem ainda não tem senha e sem convite válido pendente.
  let inviteEmailSent = false;
  let inviteSkippedReason = null;
  if (!sendInvite) {
    inviteSkippedReason = "disabled";
  } else if (hasPassword(owner)) {
    inviteSkippedReason = "has_password";
  } else if (await hasActiveInvite(db, owner.id, nowIso)) {
    inviteSkippedReason = "pending_invite";
  } else {
    const issued = await issuePasswordActionToken(db, {
      userId: owner.id,
      purpose: "invite",
      ttlMs: INVITE_TOKEN_TTL_MS,
      nowMs,
    });
    const actionUrl = `${String(publicUrl).replace(/\/+$/, "")}/redefinir-senha?token=${encodeURIComponent(issued.rawToken)}`;
    try {
      const result = await sendInviteEmail(
        { to: ownerEmail, name: owner.name || ownerName, companyName: company.name || tenantName, actionUrl },
        { env, fetchImpl },
      );
      inviteEmailSent = Boolean(result?.ok);
      if (!inviteEmailSent) inviteSkippedReason = result?.skipped ? "resend_not_configured" : "send_failed";
    } catch {
      inviteSkippedReason = "send_failed";
    }
  }

  const alreadyExisted = userExisted || companyExisted;
  return {
    status: alreadyExisted ? 200 : 201,
    body: {
      ok: true,
      product: "gumoflow",
      tenantId: String(company.id),
      companyId: Number(company.id),
      tenantName: company.name || tenantName,
      ownerEmail,
      alreadyExisted,
      inviteEmailSent,
      inviteSkippedReason,
      // Cota de IA gravada na empresa (null = segue GUMO_IA_MONTHLY_LIMIT do Flow).
      ai_monthly_limit: effectiveLimit,
      messagesLimit: effectiveLimit,
      loginUrl: `${String(publicUrl).replace(/\/+$/, "")}/login`,
    },
  };
}
