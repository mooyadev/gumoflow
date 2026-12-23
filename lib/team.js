// Equipe da loja (/equipe): acesso de cada pessoa à empresa, perfis e desativação.
// Convites seguem o fluxo único de POST /api/auth/invite (lib/auth-email.js).
//
// Titular = companies.user_id. Invariante: o titular é sempre um dono ativo. Ninguém
// tira o acesso dele por fora; quando ele mesmo sai, a titularidade passa a um sócio
// na mesma transação. Por isso a empresa nunca fica sem dono.
import { changesOf } from "./order-workflow.js";
import { can, canGrant, parseProfile, resolveAccess } from "./permissions.js";

/** Convite ainda não aceito: sem senha e sem login social. */
const PENDING_SQL = "(COALESCE(u.password_hash, '') = '' AND u.auth_provider = 'password')";

/** Acesso efetivo da pessoa na empresa, ou null (sem vínculo, desativada ou arquivada). */
export async function loadCompanyAccess(db, { userId, companyId }) {
  const id = Number(companyId);
  const uid = Number(userId);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(uid) || uid <= 0) return null;

  const row = await db
    .prepare(
      `SELECT c.user_id, m.role, m.permissions
         FROM companies c
         LEFT JOIN company_users m ON m.company_id = c.id AND m.user_id = ? AND m.active = 1
        WHERE c.id = ? AND c.archived_at IS NULL`,
    )
    .bind(uid, id)
    .first();
  if (!row) return null;
  if (Number(row.user_id) === uid) return resolveAccess({ role: "dono" });
  return row.role ? resolveAccess(row) : null;
}

/**
 * Todos os vínculos da empresa, inclusive desativados. Ordem: titular, sócios, demais
 * ativos e, por fim, desativados.
 * → [{ id, name, email, role, permissions, titular, active, pending }]
 */
export async function listTeam(db, companyId) {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.name, u.email, m.role, m.permissions,
              CASE WHEN c.user_id = u.id THEN 1 ELSE 0 END AS titular,
              CASE WHEN c.user_id = u.id THEN 1 ELSE m.active END AS active,
              CASE WHEN ${PENDING_SQL} THEN 1 ELSE 0 END AS pending
         FROM companies c
         JOIN users u
           ON u.id = c.user_id
           OR EXISTS (SELECT 1 FROM company_users x WHERE x.company_id = c.id AND x.user_id = u.id)
         LEFT JOIN company_users m ON m.company_id = c.id AND m.user_id = u.id
        WHERE c.id = ? AND c.archived_at IS NULL
        ORDER BY active DESC, titular DESC, CASE WHEN m.role = 'dono' THEN 0 ELSE 1 END, lower(u.name), u.id`,
    )
    .bind(companyId)
    .all();
  return (results ?? []).map((row) => {
    const titular = Number(row.titular) === 1;
    return {
      id: Number(row.id),
      name: row.name,
      email: row.email,
      ...resolveAccess(titular ? { role: "dono" } : row),
      titular,
      active: Number(row.active) === 1,
      pending: Number(row.pending) === 1,
    };
  });
}

const fail = (status, error) => ({ status, body: { ok: false, error } });
const LAST_OWNER =
  "Este é o último dono ativo da empresa. Promova outra pessoa a Dono / Sócio (e espere ela entrar) antes de mudar este acesso.";

// Outro dono ativo que já entrou no Flow. Confere na própria escrita: dois donos
// saindo no mesmo instante não deixam a empresa sem ninguém. Parâmetros: pessoa.
const OTHER_OWNER_SQL = `EXISTS (
  SELECT 1 FROM users u
   WHERE u.id <> ? AND u.active = 1 AND NOT ${PENDING_SQL}
     AND (EXISTS (SELECT 1 FROM companies c WHERE c.id = company_users.company_id AND c.user_id = u.id)
          OR EXISTS (SELECT 1 FROM company_users o
                      WHERE o.company_id = company_users.company_id AND o.user_id = u.id
                        AND o.role = 'dono' AND o.active = 1)))`;

/**
 * Muda o perfil (`role` + `permissions`) ou liga/desliga o acesso (`active`) de uma
 * pessoa nesta empresa. Login, outras empresas e pedidos feitos por ela não mudam.
 * → { status, body } pronto para a rota (200 | 400 | 403 | 404 | 409)
 */
export async function updateTeamMember(db, { actorId, companyId: rawCompanyId, userId, role, permissions, active }) {
  const companyId = Number(rawCompanyId) || 0;
  const team = await listTeam(db, companyId);
  const actor = team.find((person) => person.id === Number(actorId) && person.active);
  if (!can(actor, "equipe")) return fail(403, "Seu usuário não pode gerenciar a equipe desta empresa.");

  const target = team.find((person) => person.id === Number(userId));
  if (!target) return fail(404, "Esta pessoa não faz parte da equipe.");

  const changesActive = typeof active === "boolean" && role === undefined;
  const profile = changesActive
    ? { role: target.role, permissions: target.role === "personalizado" ? target.permissions : [] }
    : parseProfile({ role, permissions });
  if (!profile) return fail(400, "Escolha um perfil válido.");
  const nextActive = changesActive ? active : target.active;

  if (actor.role !== "dono") {
    if (target.id === actor.id) return fail(403, "Só um dono pode mudar o seu próprio acesso.");
    if (!canGrant(actor, target)) return fail(403, "Só um dono pode mudar o acesso desta pessoa.");
    if (!canGrant(actor, profile)) return fail(403, "Você só pode liberar módulos que também tem.");
  }

  const losesOwnership = target.active && target.role === "dono" && (!nextActive || profile.role !== "dono");
  if (target.titular && !losesOwnership) return { status: 200, body: { ok: true } };
  if (target.titular && target.id !== actor.id) {
    return fail(403, "O titular da empresa só pode ser alterado por ele mesmo.");
  }

  const stored = profile.permissions.length > 0 ? JSON.stringify(profile.permissions) : null;
  const activeFlag = nextActive ? 1 : 0;

  if (target.titular) {
    const heir = team.find((p) => p.id !== target.id && p.active && !p.pending && p.role === "dono");
    if (!heir) return fail(409, LAST_OWNER);
    const [transfer] = await db.batch([
      db
        .prepare(
          `UPDATE companies SET user_id = ?, updated_at = datetime('now')
            WHERE id = ? AND user_id = ?
              AND EXISTS (SELECT 1 FROM company_users o
                           WHERE o.company_id = companies.id AND o.user_id = ? AND o.role = 'dono' AND o.active = 1)`,
        )
        .bind(heir.id, companyId, target.id, heir.id),
      db
        .prepare(
          `INSERT INTO company_users (company_id, user_id, role, permissions, active)
           SELECT ?, ?, ?, ?, ? FROM companies WHERE id = ? AND user_id = ?
           ON CONFLICT(company_id, user_id) DO UPDATE
              SET role = excluded.role, permissions = excluded.permissions, active = excluded.active`,
        )
        .bind(companyId, target.id, profile.role, stored, activeFlag, companyId, heir.id),
    ]);
    if (changesOf(transfer) !== 1) return fail(409, LAST_OWNER);
    return { status: 200, body: { ok: true, message: `${heir.name} agora é o titular da empresa.` } };
  }

  const guard = losesOwnership ? `AND ${OTHER_OWNER_SQL}` : "";
  const result = await db
    .prepare(
      `UPDATE company_users SET role = ?, permissions = ?, active = ?
        WHERE company_id = ? AND user_id = ? ${guard}`,
    )
    .bind(profile.role, stored, activeFlag, companyId, target.id, ...(losesOwnership ? [target.id] : []))
    .run();
  if (changesOf(result) !== 1) {
    return losesOwnership ? fail(409, LAST_OWNER) : fail(404, "Esta pessoa não faz parte da equipe.");
  }
  return { status: 200, body: { ok: true } };
}
