"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { normalizeReceivableFilter } from "@/lib/payment-terms";
import { markInstallmentPaid, undoInstallmentPayment } from "@/lib/receivables";
import { canUseModule } from "@/lib/roles";

// "Marcar como pago" em 1 clique (Financeiro e tela do pedido). Exige o módulo Financeiro.
export async function markPaid(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canUseModule(user.id, company.id, "financeiro"))) redirect("/pedidos");

  const result = await markInstallmentPaid(await getDB(), {
    companyId: company.id,
    parcelaId: Number(formData.get("parcelaId")),
  });
  backToOrigin(formData, result.ok ? { order: "parcela-paga", list: "pago" } : { order: "parcela-erro", list: "erro" });
}

// Desfaz um pagamento marcado por engano. Exige o módulo Financeiro.
export async function undoPaid(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canUseModule(user.id, company.id, "financeiro"))) redirect("/pedidos");

  const result = await undoInstallmentPayment(await getDB(), {
    companyId: company.id,
    parcelaId: Number(formData.get("parcelaId")),
  });
  backToOrigin(
    formData,
    result.ok ? { order: "parcela-desfeita", list: "desfeito" } : { order: "parcela-erro", list: "erro" },
  );
}

// Atualiza as duas telas e volta para a de origem com o aviso certo.
function backToOrigin(formData, notice) {
  const orderId = Number(formData.get("orderId"));
  const hasOrder = Number.isInteger(orderId) && orderId > 0;
  revalidatePath("/financeiro");
  if (hasOrder) revalidatePath(`/pedidos/${orderId}`);

  if (formData.get("returnTo") === "pedido" && hasOrder) redirect(`/pedidos/${orderId}?ok=${notice.order}`);
  redirect(`/financeiro?filtro=${normalizeReceivableFilter(formData.get("filtro"))}&ok=${notice.list}`);
}
