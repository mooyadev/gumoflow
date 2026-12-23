"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB, get } from "@/lib/db";
import { canUseModule } from "@/lib/roles";
import { normalizeSlug, generateUniqueSlug } from "@/lib/catalogo-online";

/**
 * Salva as configurações do catálogo online da empresa.
 * Exige o módulo de catálogo, preços e estoque.
 */
export async function saveConfigCatalogoOnline(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const isManager = await canUseModule(user.id, company.id, "catalogo");
  if (!isManager) {
    return { ok: false, error: "Seu usuário não pode alterar o catálogo online." };
  }

  const db = await getDB();

  const ativo = formData.get("catalogo_ativo") === "1" ? 1 : 0;
  const exibirPreco = formData.get("catalogo_exibir_preco") === "1" ? 1 : 0;
  const ocultarSemEstoque = formData.get("catalogo_ocultar_sem_estoque") === "1" ? 1 : 0;

  // Slug: validar e garantir unicidade.
  const rawSlug = String(formData.get("catalogo_slug") ?? "").trim();
  let slug = null;
  if (rawSlug) {
    slug = normalizeSlug(rawSlug);
    if (!slug) {
      return {
        ok: false,
        error: "Slug inválido. Use de 3 a 40 caracteres: letras minúsculas, números e hífens.",
      };
    }
    // Verifica conflito com outra empresa.
    const conflict = await db
      .prepare("SELECT id FROM companies WHERE catalogo_slug = ? AND id <> ?")
      .bind(slug, company.id)
      .first();
    if (conflict) {
      return { ok: false, error: "Este slug já está em uso por outra loja. Escolha outro." };
    }
  }

  await db
    .prepare(
      `UPDATE companies
          SET catalogo_ativo = ?,
              catalogo_slug = ?,
              catalogo_exibir_preco = ?,
              catalogo_ocultar_sem_estoque = ?,
              updated_at = datetime('now')
        WHERE id = ?`,
    )
    .bind(ativo, slug, exibirPreco, ocultarSemEstoque, company.id)
    .run();

  revalidatePath("/catalogo/catalogo-online");
  if (slug) revalidatePath(`/loja/${slug}`);

  return { ok: true, slug };
}

/**
 * Gera um slug único a partir do nome da empresa e retorna ao cliente.
 */
export async function generateSlugAction() {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const isManager = await canUseModule(user.id, company.id, "catalogo");
  if (!isManager) {
    return { ok: false, error: "Sem permissão." };
  }

  const db = await getDB();
  const row = await get("SELECT name FROM companies WHERE id = ?", [company.id]);
  const slug = await generateUniqueSlug(db, row?.name || "loja", company.id);
  return { ok: true, slug };
}
