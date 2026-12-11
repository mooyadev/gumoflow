import { get } from "@/lib/db";
import { orderNumber } from "@/lib/format";
import { renderOrderPdf } from "@/lib/order-pdf";

export const runtime = "nodejs";

// PDF público: quem tem o link recebe o arquivo, sem login.
// O endereço leva um código longo e aleatório, criado em Pedido.
export async function GET(request, { params }) {
  const { token } = await params;
  const order = await get("SELECT id, number FROM orders WHERE share_token = ?", [String(token)]);
  if (!order) return new Response("Link inválido", { status: 404 });

  const { searchParams } = new URL(request.url);
  const result = await renderOrderPdf({ orderId: order.id, modelo: searchParams.get("modelo"), request });
  if (!result) return new Response("Pedido não encontrado", { status: 404 });

  return new Response(result.pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${result.modelo}-${orderNumber(order.number)}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
