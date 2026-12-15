"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { get, run } from "@/lib/db";

// Permite que o cliente aprove um orçamento pela página pública /p/[token].
// Não interfere na aprovação manual pelo vendedor e só atua quando status = 'orcamento'.
export async function approvePublicQuote(formData) {
  const token = String(formData.get("token") ?? "").trim();
  if (!token) redirect("/");

  const order = await get("SELECT id, status FROM orders WHERE share_token = ?", [token]);
  if (!order) redirect("/");

  if (order.status === "orcamento") {
    await run(
      `UPDATE orders
          SET status = 'aprovado',
              client_approved_at = datetime('now'),
              updated_at = datetime('now')
        WHERE id = ? AND status = 'orcamento'`,
      [order.id],
    );

    revalidatePath(`/p/${token}`);
    revalidatePath("/pedidos");
    revalidatePath(`/pedidos/${order.id}`);
    revalidatePath("/relatorios");
    redirect(`/p/${token}?aprovado=1`);
  }

  redirect(`/p/${token}`);
}
