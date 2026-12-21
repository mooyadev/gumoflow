"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDB } from "@/lib/db";
import { approvePublicQuoteCore, normalizeShareToken } from "@/lib/share-link";

// Permite que o cliente aprove um orçamento pela página pública /p/[token].
// Não interfere na aprovação manual pelo vendedor e só atua quando status = 'orcamento',
// com link ainda válido (não revogado) e empresa ativa (não arquivada).
export async function approvePublicQuote(formData) {
  const token = normalizeShareToken(formData.get("token"));
  if (!token) redirect("/");

  const result = await approvePublicQuoteCore(await getDB(), token);
  if (!result.ok && result.reason === "not_found") redirect("/");

  if (result.ok) {
    revalidatePath(`/p/${token}`);
    revalidatePath("/pedidos");
    if (result.orderId) revalidatePath(`/pedidos/${result.orderId}`);
    revalidatePath("/relatorios");
    revalidatePath("/financeiro");
    redirect(`/p/${token}?aprovado=1`);
  }

  redirect(`/p/${token}`);
}
