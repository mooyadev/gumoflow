"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDB } from "@/lib/db";
import { deleteLoginCore } from "@/lib/user-deletion";

// Convites: o único fluxo é o unificado via Resend (POST /api/auth/invite, link
// /redefinir-senha com token de 48h). O convite legado (/convite/[token], tabela
// `invites`, links de 30 dias sem e-mail) foi desativado na v1.6.5.

// Apaga um login de cliente. Só o dono do Gumô Flow, e só com o e-mail do login
// digitado como confirmação (regras e tratamento da Gumô IA em lib/user-deletion.js).
export async function deleteLogin(formData) {
  const user = await requireUser();
  if (!user.isOwner) redirect("/pedidos");

  const result = await deleteLoginCore(await getDB(), {
    actor: user,
    targetId: formData.get("id"),
    confirmation: formData.get("confirm_email"),
  });

  if (!result.ok) {
    if (result.reason === "forbidden") redirect("/pedidos");
    redirect(`/usuarios?erro=${result.reason}`);
  }

  revalidatePath("/usuarios");
  redirect("/usuarios?ok=excluido");
}
