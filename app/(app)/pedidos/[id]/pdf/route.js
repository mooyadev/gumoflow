import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { get } from "@/lib/db";
import { orderNumber } from "@/lib/format";
import { renderOrderPdf } from "@/lib/order-pdf";

export const runtime = "nodejs";

export async function GET(request, { params }) {
  const user = await requireUser();
  const active = await requireCompany(user.id);

  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId)) return new Response("Pedido inválido", { status: 400 });

  // O pedido precisa ser da empresa em uso.
  const own = await get("SELECT id FROM orders WHERE id = ? AND company_id = ?", [
    orderId,
    active.id,
  ]);
  if (!own) return new Response("Pedido não encontrado", { status: 404 });

  const { searchParams } = new URL(request.url);
  const result = await renderOrderPdf({
    orderId,
    modelo: searchParams.get("modelo"),
    request,
  });
  if (!result) return new Response("Pedido não encontrado", { status: 404 });

  return new Response(result.pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${result.modelo}-${orderNumber(result.order.number)}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
