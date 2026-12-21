"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { normalizeReceivableFilter } from "@/lib/payment-terms";
import { markInstallmentPaid } from "@/lib/receivables";
import { canManageCompany } from "@/lib/roles";

// "Marcar como pago" em 1 clique (Financeiro e tela do pedido). Só o dono mexe no caixa.
export async function markPaid(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canManageCompany(user.id, company.id))) redirect("/pedidos");

  const parcelaId = Number(formData.get("parcelaId"));
  const orderId = Number(formData.get("orderId"));
  const back = String(formData.get("returnTo") ?? "");
  const db = await getDB();
  const result = await markInstallmentPaid(db, { companyId: company.id, parcelaId });

  revalidatePath("/financeiro");
  if (Number.isInteger(orderId) && orderId > 0) revalidatePath(`/pedidos/${orderId}`);

  if (back === "pedido" && Number.isInteger(orderId) && orderId > 0) {
    redirect(`/pedidos/${orderId}?ok=${result.ok ? "parcela-paga" : "parcela-erro"}`);
  }
  const filter = normalizeReceivableFilter(formData.get("filtro"));
  redirect(`/financeiro?filtro=${filter}&ok=${result.ok ? "pago" : "erro"}`);
}
