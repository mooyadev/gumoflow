import { get } from "./db";

// Papel da pessoa na empresa: \"dono\" manda em tudo; \"vendedor\" faz orçamento e pedido.
export async function getCompanyRole(user, companyId) {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const company = await get("SELECT id, user_id FROM companies WHERE id = ? AND archived_at IS NULL", [
    id,
  ]);
  if (!company) return null;
  if (company.user_id === user.id) return "dono";

  const member = await get("SELECT role FROM company_users WHERE company_id = ? AND user_id = ?", [
    id,
    user.id,
  ]);
  if (!member) return null;
  return member.role === "dono" ? "dono" : "vendedor";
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
