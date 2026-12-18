"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { get, getDB } from "@/lib/db";

// Convites: o único fluxo é o unificado via Resend (POST /api/auth/invite, link
// /redefinir-senha com token de 48h). O convite legado (/convite/[token], tabela
// `invites`, links de 30 dias sem e-mail) foi desativado na v1.6.5.

// Apaga um login de cliente. Só o dono do Gumô Flow.
export async function deleteLogin(formData) {
  const user = await requireUser();
  if (!user.isOwner) redirect("/pedidos");

  const id = Number(formData.get("id"));
  const target = Number.isInteger(id)
    ? await get("SELECT id, is_owner FROM users WHERE id = ?", [id])
    : null;

  if (!target) redirect("/usuarios?erro=sumiu");
  if (target.id === user.id || target.is_owner) redirect("/usuarios?erro=dono");

  // A empresa de um login só pode sumir se ninguém mais a usa.
  const sharedWithOthers = await get(
    `SELECT 1 AS found
       FROM companies c
       JOIN company_users m ON m.company_id = c.id
      WHERE c.user_id = ? AND m.user_id <> ?
      LIMIT 1`,
    [id, id],
  );
  if (sharedWithOthers) redirect("/usuarios?erro=compartilhada");

  const targetEmail = await get("SELECT email FROM users WHERE id = ?", [id]);

  const db = await getDB();
  const theirProducts =
    "SELECT id FROM products WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)";
  const theirOrders =
    "SELECT id FROM orders WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)";

  // A ordem importa: as tabelas filhas não têm ON DELETE CASCADE.
  await db.batch([
    db.prepare("UPDATE orders SET created_by = NULL WHERE created_by = ?").bind(id),
    db.prepare("UPDATE stock_movements SET created_by = NULL WHERE created_by = ?").bind(id),
    db.prepare(`DELETE FROM stock_movements WHERE product_id IN (${theirProducts})`).bind(id),
    db.prepare(`DELETE FROM order_items WHERE order_id IN (${theirOrders})`).bind(id),
    db.prepare(`DELETE FROM product_images WHERE product_id IN (${theirProducts})`).bind(id),
    db.prepare("DELETE FROM orders WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)").bind(id),
    db.prepare("DELETE FROM products WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)").bind(id),
    db.prepare("DELETE FROM clients WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)").bind(id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?").bind(String(id)),
    // Tira o acesso às empresas compartilhadas, sem apagar os dados delas.
    db.prepare("DELETE FROM company_users WHERE user_id = ?").bind(id),
    db.prepare(
      "DELETE FROM company_users WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)",
    ).bind(id),
    db.prepare("DELETE FROM companies WHERE user_id = ?").bind(id),
    // Some o histórico de convites do login apagado.
    db.prepare("DELETE FROM invites WHERE email = ?").bind(targetEmail?.email ?? ""),
    db.prepare("DELETE FROM users WHERE id = ?").bind(id),
  ]);

  revalidatePath("/usuarios");
  redirect("/usuarios?ok=excluido");
}
