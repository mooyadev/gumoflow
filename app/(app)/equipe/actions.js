"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDB } from "@/lib/db";
import { removeTeamMember } from "@/lib/team";

// Usa a empresa do formulário, não a ativa: outra aba pode ter trocado de empresa.
// removeTeamMember confere no banco se quem pede é dono dela.
export async function removeMember(formData) {
  const user = await requireUser();
  const result = await removeTeamMember(await getDB(), {
    companyId: Number(formData.get("companyId")),
    actorId: user.id,
    userId: Number(formData.get("userId")),
  });
  if (result.reason === "forbidden") redirect("/pedidos");

  revalidatePath("/equipe");
  redirect(result.ok ? "/equipe?ok=removido" : `/equipe?erro=${result.reason}`);
}
