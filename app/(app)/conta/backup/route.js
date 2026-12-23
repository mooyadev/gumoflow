import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all } from "@/lib/db";
import { backupFileName, buildBackupCsv } from "@/lib/backup";
import { denyUnless } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";

export const runtime = "nodejs";

// Baixa uma planilha com os dados da empresa em uso.
export async function GET() {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const denied = denyUnless(await getCompanyAccess(user, company.id), "configuracoes");
  if (denied) return denied;

  const clients = await all(
    "SELECT name, phone, document, address, active, created_at FROM clients WHERE company_id = ? ORDER BY name",
    [company.id],
  );

  const products = await all(
    `SELECT code, name, category, unit, price_cents, stock, min_stock, active
       FROM products
      WHERE company_id = ?
      ORDER BY code`,
    [company.id],
  );

  const orders = await all(
    `SELECT o.number, o.status, o.total_cents, o.created_at, c.name AS client_name
       FROM orders o
       JOIN clients c ON c.id = o.client_id
      WHERE o.company_id = ?
      ORDER BY o.number`,
    [company.id],
  );

  const items = await all(
    `SELECT o.number, i.description, i.quantity, i.unit, i.unit_price_cents
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
      WHERE o.company_id = ?
      ORDER BY o.number, i.id`,
    [company.id],
  );

  const csv = buildBackupCsv({ company, clients, products, orders, items });

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${backupFileName(company.name)}"`,
      "Cache-Control": "no-store",
    },
  });
}
