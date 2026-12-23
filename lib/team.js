// Equipe da loja (/equipe): quem acessa a empresa e a remoção de vendedores.
// Convites seguem o fluxo único de POST /api/auth/invite (lib/auth-email.js).
import { changesOf } from "./order-workflow.js";

/** Pessoas com acesso à empresa, donos primeiro. → [{ id, name, email, role, pending }] */
export async function listTeam(db, companyId) {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.name, u.email,
              CASE WHEN c.user_id = u.id OR m.role = 'dono' THEN 'dono' ELSE 'vendedor' END AS role,
              CASE WHEN COALESCE(u.password_hash, '') = '' AND u.auth_provider = 'password' THEN 1 ELSE 0 END AS pending
         FROM companies c
         JOIN users u
           ON u.id = c.user_id
           OR EXISTS (SELECT 1 FROM company_users x WHERE x.company_id = c.id AND x.user_id = u.id)
         LEFT JOIN company_users m ON m.company_id = c.id AND m.user_id = u.id
        WHERE c.id = ? AND c.archived_at IS NULL
        ORDER BY CASE WHEN c.user_id = u.id THEN 0 WHEN m.role = 'dono' THEN 1 ELSE 2 END, lower(u.name), u.id`,
    )
    .bind(companyId)
    .all();
  return (results ?? []).map((row) => ({
    id: Number(row.id),
    name: row.name,
    email: row.email,
    role: row.role,
    pending: Number(row.pending) === 1,
  }));
}

/**
 * Tira o acesso de um vendedor a esta empresa. O login, as outras empresas dele e os
 * pedidos que ele fez continuam. Donos não saem por aqui.
 * → { ok: true } | { ok: false, reason: "forbidden" | "not_found" | "dono" }
 */
export async function removeTeamMember(db, { companyId, actorId, userId }) {
  const team = await listTeam(db, Number(companyId) || 0);
  const roleOf = (id) => team.find((person) => person.id === Number(id))?.role;
  if (roleOf(actorId) !== "dono") return { ok: false, reason: "forbidden" };
  const role = roleOf(userId);
  if (!role) return { ok: false, reason: "not_found" };
  if (role === "dono") return { ok: false, reason: "dono" };

  const result = await db
    .prepare("DELETE FROM company_users WHERE company_id = ? AND user_id = ? AND role <> 'dono'")
    .bind(Number(companyId), Number(userId))
    .run();
  return changesOf(result) === 1 ? { ok: true } : { ok: false, reason: "not_found" };
}
