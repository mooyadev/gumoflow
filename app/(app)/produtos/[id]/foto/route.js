import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { get } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(request, { params }) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const { id } = await params;
  const productId = Number(id);
  if (!Number.isInteger(productId)) return new Response("Produto inválido", { status: 400 });

  const row = await get(
    `SELECT pi.mime, pi.bytes
       FROM product_images pi
       JOIN products p ON p.id = pi.product_id
      WHERE pi.product_id = ? AND p.company_id = ?`,
    [productId, company.id],
  );
  if (!row) return new Response("Foto não encontrada", { status: 404 });

  // O D1 devolve o BLOB como uma lista de bytes.
  const bytes = row.bytes instanceof ArrayBuffer ? new Uint8Array(row.bytes) : Uint8Array.from(row.bytes);

  return new Response(bytes, {
    headers: {
      "Content-Type": row.mime || "image/jpeg",
      "Cache-Control": "private, max-age=60",
    },
  });
}
