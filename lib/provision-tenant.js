// Endpoint interno de provisionamento 1-clique (Gumô Núcleo -> Gumô Flow).
//
// Espelha o contrato do Gumô Bid (`worker/provision.js`):
// - `Authorization: Bearer <token>` comparado em tempo constante. O token é
//   FLOW_PROVISION_TOKEN quando configurado (override só para esta rota) ou,
//   senão, NUCLEO_SYNC_TOKEN. Sem nenhum dos dois: HTTP 503. Token errado: 401.
// - Idempotência (v1.11.0) — um mesmo e-mail pode ser dono de várias empresas:
//   · com CNPJ: o CNPJ identifica a empresa. Mesmo CNPJ ativo → devolve a mesma
//     empresa (sem duplicar e sem reenviar e-mail). CNPJ novo → cria outra empresa,
//     mesmo que o e-mail já exista (o login existente vira dono dela). Exceção: se o
//     login já tem uma empresa SEM CNPJ e com o mesmo nome, ela é adotada (recebe o
//     CNPJ) em vez de duplicada.
//   · sem CNPJ: e-mail + nome da empresa normalizado (sem acento/caixa/espaços extras).
//     Mesmo nome → mesma empresa; nome diferente → nova empresa no mesmo login.
//   · Nunca altera senha, nome ou status de um login que já existe.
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
import { sendCompanyAccessEmail, sendInviteEmail } from "./email-resend.js";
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

/** Nome comparável: sem acento, minúsculo, pontuação e espaços repetidos removidos. */
export function normalizeCompanyName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function findCompanyByCnpj(db, cnpjDigits) {
  if (!cnpjDigits) return null;
  return db
    .prepare(
      "SELECT id, user_id, name, cnpj FROM companies WHERE cnpj = ? AND archived_at IS NULL ORDER BY id LIMIT 1",
    )
    .bind(cnpjDigits)
    .first();
}

/** Empresas ativas em que o login é dono (próprias ou como `dono` convidado). */
async function listOwnerCompanies(db, userId) {
  const res = await db
    .prepare(
      `SELECT c.id, c.user_id, c.name, c.cnpj
         FROM companies c
        WHERE c.archived_at IS NULL
          AND (c.user_id = ?
               OR EXISTS (SELECT 1 FROM company_users m
                           WHERE m.company_id = c.id AND m.user_id = ? AND m.role = 'dono' AND m.active = 1))
        ORDER BY c.id`,
    )
    .bind(userId, userId)
    .all();
  return res?.results ?? [];
}

async function findOwnerCompanyByName(db, userId, tenantName, { onlyWithoutCnpj = false } = {}) {
  const wanted = normalizeCompanyName(tenantName);
  if (!wanted) return null;
  const companies = await listOwnerCompanies(db, userId);
  return (
    companies.find(
      (c) => normalizeCompanyName(c.name) === wanted && (!onlyWithoutCnpj || !String(c.cnpj || "").trim()),
    ) || null
  );
}

/**
 * Cria a empresa de forma atômica: a própria instrução INSERT confere que o CNPJ (ou,
 * sem CNPJ, o mesmo nome no mesmo dono) ainda não existe — dois cliques simultâneos
 * no Núcleo nunca geram duas empresas. Retorna `{ company, created }`.
 */
async function createCompanyOnce(db, { ownerId, tenantName, cnpjDigits }) {
  const guard = cnpjDigits
    ? "NOT EXISTS (SELECT 1 FROM companies x WHERE x.cnpj = ? AND x.archived_at IS NULL)"
    : "NOT EXISTS (SELECT 1 FROM companies x WHERE x.user_id = ? AND x.cnpj IS NULL AND x.archived_at IS NULL AND lower(trim(x.name)) = lower(trim(?)))";
  const guardParams = cnpjDigits ? [cnpjDigits] : [ownerId, tenantName];
  const res = await db
    .prepare(`INSERT INTO companies (user_id, name, cnpj) SELECT ?, ?, ? WHERE ${guard}`)
    .bind(ownerId, tenantName, cnpjDigits || null, ...guardParams)
    .run();
  const created = Number(res?.meta?.changes ?? res?.changes ?? 0) === 1;

  let company = null;
  if (cnpjDigits) {
    company = await findCompanyByCnpj(db, cnpjDigits);
  } else {
    company = await db
      .prepare(
        `SELECT id, user_id, name, cnpj FROM companies
          WHERE user_id = ? AND cnpj IS NULL AND archived_at IS NULL AND lower(trim(name)) = lower(trim(?))
          ORDER BY id DESC LIMIT 1`,
      )
      .bind(ownerId, tenantName)
      .first();
  }
  return { company, created };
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

  // 1. Login pelo e-mail (nunca altera senha, nome ou status de quem já existe).
  let owner = await findUserByEmail(db, ownerEmail);
  const userExisted = Boolean(owner);
  if (owner && Number(owner.active) === 0) {
    return {
      status: 409,
      body: { error: "Este e-mail pertence a um login desativado no Gumô Flow. Reative-o manualmente." },
    };
  }
  if (!owner) {
    // INSERT OR IGNORE: e-mail é UNIQUE; um clique duplicado reaproveita o login criado.
    await db
      .prepare(
        "INSERT OR IGNORE INTO users (name, email, password_hash, auth_provider, active) VALUES (?, ?, '', 'password', 1)",
      )
      .bind(ownerName, ownerEmail)
      .run();
    owner = await findUserByEmail(db, ownerEmail);
    if (!owner) {
      return { status: 500, body: { error: "Não foi possível criar o login do responsável." } };
    }
  }

  // 2. Empresa (ver regras de idempotência no topo do arquivo).
  let company = null;
  let companyCreated = false;
  let resolution = "";
  if (cnpjDigits) {
    company = await findCompanyByCnpj(db, cnpjDigits);
    if (company) {
      resolution = "same_cnpj";
    } else if (userExisted) {
      // CNPJ novo: só reaproveita uma empresa do mesmo login que ainda não tem CNPJ e
      // tem o mesmo nome (ex.: 1º provisionamento feito sem CNPJ).
      company = await findOwnerCompanyByName(db, owner.id, tenantName, { onlyWithoutCnpj: true });
      if (company) {
        await db
          .prepare("UPDATE companies SET cnpj = ?, updated_at = datetime('now') WHERE id = ? AND cnpj IS NULL")
          .bind(cnpjDigits, company.id)
          .run();
        company = { ...company, cnpj: cnpjDigits };
        resolution = "adopted_unnamed_cnpj";
      }
    }
  } else if (userExisted) {
    company = await findOwnerCompanyByName(db, owner.id, tenantName);
    if (company) resolution = "same_name";
  }

  if (!company) {
    const result = await createCompanyOnce(db, { ownerId: owner.id, tenantName, cnpjDigits });
    company = result.company;
    companyCreated = result.created;
    resolution = result.created
      ? userExisted
        ? "new_company_existing_owner"
        : "new_owner_new_company"
      : cnpjDigits
        ? "same_cnpj"
        : "same_name";
    if (!company) {
      return { status: 500, body: { error: "Não foi possível criar a empresa." } };
    }
  }

  // Mesmo CNPJ provisionado com outro e-mail: o novo login entra como dono adicional.
  if (!companyCreated && Number(company.user_id ?? owner.id) !== Number(owner.id)) {
    await db
      .prepare("INSERT OR IGNORE INTO company_users (company_id, user_id, role) VALUES (?, ?, 'dono')")
      .bind(company.id, owner.id)
      .run();
  }

  // Cota de IA só muda quando veio no payload (sempre na empresa resolvida acima).
  if (aiMonthlyLimit !== null) {
    await db
      .prepare("UPDATE companies SET ai_monthly_limit = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(aiMonthlyLimit, company.id)
      .run();
  }
  const savedLimit = await db.prepare("SELECT ai_monthly_limit FROM companies WHERE id = ?").bind(company.id).first();
  const effectiveLimit = Number(savedLimit?.ai_monthly_limit) > 0 ? Number(savedLimit.ai_monthly_limit) : null;

  // 3. E-mail — nunca em provisionamento repetido (empresa já existente):
  //    · login novo ou sem senha → convite para criar a senha (48 h), se não houver um pendente;
  //    · login com senha que ganhou outra empresa → aviso "nova empresa liberada".
  const baseUrl = String(publicUrl).replace(/\/+$/, "");
  let inviteEmailSent = false;
  let companyAccessEmailSent = false;
  let inviteSkippedReason = null;
  if (!sendInvite) {
    inviteSkippedReason = "disabled";
  } else if (!companyCreated) {
    inviteSkippedReason = "already_provisioned";
  } else if (hasPassword(owner)) {
    try {
      const result = await sendCompanyAccessEmail(
        { to: ownerEmail, name: owner.name || ownerName, companyName: company.name || tenantName, actionUrl: `${baseUrl}/login` },
        { env, fetchImpl },
      );
      companyAccessEmailSent = Boolean(result?.ok);
      if (!companyAccessEmailSent) inviteSkippedReason = result?.skipped ? "resend_not_configured" : "send_failed";
    } catch {
      inviteSkippedReason = "send_failed";
    }
  } else if (await hasActiveInvite(db, owner.id, nowIso)) {
    inviteSkippedReason = "pending_invite";
  } else {
    const issued = await issuePasswordActionToken(db, {
      userId: owner.id,
      purpose: "invite",
      ttlMs: INVITE_TOKEN_TTL_MS,
      nowMs,
    });
    const actionUrl = `${baseUrl}/redefinir-senha?token=${encodeURIComponent(issued.rawToken)}`;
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

  // `alreadyExisted` passa a falar da EMPRESA: um login existente que ganha uma
  // empresa nova recebe 201 com o novo companyId.
  const alreadyExisted = !companyCreated;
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
      ownerExisted: userExisted,
      resolution,
      inviteEmailSent,
      companyAccessEmailSent,
      inviteSkippedReason,
      // Cota de IA gravada na empresa (null = segue GUMO_IA_MONTHLY_LIMIT do Flow).
      ai_monthly_limit: effectiveLimit,
      messagesLimit: effectiveLimit,
      loginUrl: `${baseUrl}/login`,
    },
  };
}
