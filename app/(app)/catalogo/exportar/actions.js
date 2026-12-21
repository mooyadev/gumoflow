"use server";

import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { createCatalogLink, normalizeCatalogOptions } from "@/lib/catalog-export";

// Gera o link leve do catálogo (para catálogos grandes ou para não anexar arquivo).
export async function createCatalogShareLink(rawOptions) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const checked = normalizeCatalogOptions(rawOptions ?? {});
  if (!checked.ok) return { ok: false, error: checked.error };
  const result = await createCatalogLink(await getDB(), {
    companyId: company.id,
    userId: user.id,
    options: checked.options,
  });
  if (!result.ok) return result;
  return { ok: true, path: `/c/${result.token}` };
}
