import { cache } from "react";
import { getDB } from "./db";
import { can } from "./permissions";
import { loadCompanyAccess } from "./team";

const loadCached = cache(async (userId, companyId) => loadCompanyAccess(await getDB(), { userId, companyId }));

// Acesso da pessoa na empresa: { role, permissions } ou null (lib/permissions.js).
export async function getCompanyAccess(user, companyId) {
  return user?.id ? loadCached(Number(user.id), Number(companyId)) : null;
}

// Confere um módulo direto no banco. Use em toda ação ou rota que muda dados.
export async function canUseModule(userId, companyId, moduleId) {
  return can(await loadCompanyAccess(await getDB(), { userId, companyId }), moduleId);
}

// Só o dono: empresa, Pix, avisos, tema, backup e ativação de clientes.
export async function canManageCompany(userId, companyId) {
  return canUseModule(userId, companyId, "configuracoes");
}
