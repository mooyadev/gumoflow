import { cache } from "react";
import { get } from "./db";

const getCompanyRoleCached = cache(async function getCompanyRoleCached(userId, companyId) {
  const id = Number(companyId);
  const uid = Number(userId);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(uid) || uid <= 0) return null;

  const row = await get(
    `SELECT c.user_id, m.role
       FROM companies c
       LEFT JOIN company_users m
         ON m.company_id = c.id AND m.user_id = ?
      WHERE c.id = ? AND c.archived_at IS NULL`,
    [uid, id],
  );
  if (!row) return null;
  if (row.user_id === uid) return "dono";
  if (!row.role) return null;
  return row.role === "dono" ? "dono" : "vendedor";
});

// Papel da pessoa na empresa: "dono" manda em tudo; "vendedor" faz orçamento e pedido.
export async function getCompanyRole(user, companyId) {
  if (!user?.id) return null;
  return getCompanyRoleCached(user.id, companyId);
}

// Só o dono da empresa muda preço, catálogo, empresa e backup.
export async function canManageCompany(userId, companyId) {
  const company = await get("SELECT id, user_id FROM companies WHERE id = ? AND archived_at IS NULL", [
    Number(companyId),
  ]);
  if (!company) return false;
  if (company.user_id === userId) return true;

  const member = await get("SELECT role FROM company_users WHERE company_id = ? AND user_id = ?", [
    company.id,
    userId,
  ]);
  return member?.role === "dono";
}
