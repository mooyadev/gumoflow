import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { all, get } from "./db";
import { normalizeThemeAccent, normalizeThemeMode } from "./themes";

const COOKIE = "empresa";

export const NO_COMPANY_PATH = "/sem-empresa";

export const COMPANY_COOKIE = COOKIE;

// Empresas deste login, da mais antiga para a mais nova.
// Conta a empresa própria e as empresas em que a pessoa é membro ativo.
// Empresa arquivada fica fora da lista e do menu.
export const listCompanies = cache(async function listCompanies(userId) {
  const rows = await all(
    `SELECT c.id, c.user_id, c.name,
            CASE WHEN c.logo IS NULL THEN 0 ELSE 1 END AS has_logo,
            c.theme_mode, c.theme_accent,
            c.updated_at
       FROM companies c
      WHERE (c.user_id = ?
         OR EXISTS (
              SELECT 1 FROM company_users m
               WHERE m.company_id = c.id AND m.user_id = ? AND m.active = 1
            ))
        AND c.archived_at IS NULL
      ORDER BY c.id`,
    [userId, userId],
  );

  return rows.map((row) => {
    const themeMode = normalizeThemeMode(row.theme_mode);
    const themeAccent = normalizeThemeAccent(row.theme_accent);
    return {
      id: row.id,
      name: row.name || "",
      hasLogo: Boolean(row.has_logo),
      version: row.updated_at || "",
      owned: row.user_id === userId,
      theme_mode: themeMode,
      theme_accent: themeAccent,
      themeMode,
      themeAccent,
    };
  });
});

// Empresas que a pessoa é dona e arquivou. Aparecem só em Conta.
export async function listArchivedCompanies(userId) {
  const rows = await all(
    `SELECT c.id, c.name, c.archived_at
       FROM companies c
      WHERE c.user_id = ? AND c.archived_at IS NOT NULL
      ORDER BY c.id`,
    [userId],
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name || "",
    archivedAt: row.archived_at,
  }));
}

// Confere se este login pode usar a empresa: é dono ou foi convidado para ela.
export async function canAccessCompany(userId, companyId) {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) return null;

  return get(
    `SELECT c.id, c.user_id
       FROM companies c
      WHERE c.id = ?
        AND c.archived_at IS NULL
        AND (
          c.user_id = ?
          OR EXISTS (
            SELECT 1 FROM company_users m
             WHERE m.company_id = c.id AND m.user_id = ? AND m.active = 1
          )
        )`,
    [id, userId, userId],
  );
}

// Empresa do perfil ativo: a escolhida no cookie ou a primeira.
export const getActiveCompany = cache(async function getActiveCompany(userId) {
  const [companies, store] = await Promise.all([listCompanies(userId), cookies()]);
  if (companies.length === 0) return null;

  const wanted = Number(store.get(COOKIE)?.value);
  return companies.find((company) => company.id === wanted) ?? companies[0];
});

// Sem empresa ativa (nunca vinculada ou arquivada), leva para uma tela em pt-BR
// em vez de estourar a tela genérica "Application error". `redirect()` funciona em
// páginas, Server Actions e Route Handlers.
export async function requireCompany(userId) {
  const company = await getActiveCompany(userId);
  if (!company) redirect(NO_COMPANY_PATH);
  return company;
}
