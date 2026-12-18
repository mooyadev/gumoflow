import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import {
  buildOrdersCsv,
  loadOrdersForExport,
  ordersCsvFileName,
  parseOrderListParams,
} from "@/lib/orders-list";

export const runtime = "nodejs";

// Exporta em CSV os pedidos da empresa ativa com o mesmo filtro e busca da tela
// /pedidos (todas as páginas). Disponível para dono e vendedor, que já veem esses
// pedidos na lista; custo e margem não entram no arquivo.
export async function GET(request) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const { searchParams } = new URL(request.url);
  const { status, q } = parseOrderListParams(searchParams);
  const rows = await loadOrdersForExport(await getDB(), { companyId: company.id, status, q });

  return new Response(buildOrdersCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ordersCsvFileName({ status })}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
