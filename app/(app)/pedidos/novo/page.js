import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, getDB } from "@/lib/db";
import { loadProductTiers } from "@/lib/pricing";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import NewOrderForm from "./new-order-form";

export const metadata = { title: "Novo orçamento — Gumô Flow" };

export default async function NewOrderPage() {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const access = await getCompanyAccess(user, company.id);
  const canPrice = can(access, "catalogo");
  const costColumn = canPrice ? ", p.cost_cents" : "";

  const clients = await all(
    "SELECT id, name FROM clients WHERE company_id = ? AND active = 1 ORDER BY name",
    [company.id],
  );
  const rows = await all(
    `SELECT p.id, p.name, p.code, p.category, p.unit, p.price_cents, p.stock, p.image_url${costColumn},
            p.min_qty, p.pack_multiple,
            EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = p.id) AS has_image
       FROM products p
      WHERE p.company_id = ? AND p.active = 1
      ORDER BY p.name`,
    [company.id],
  );
  const tiers = await loadProductTiers(await getDB(), company.id);
  const products = rows.map((product) => ({ ...product, tiers: tiers.get(Number(product.id)) ?? [] }));

  return (
    <>
      <Link href="/pedidos" className="back">
        ← Pedidos
      </Link>
      <div className="page-head">
        <div>
          <h1>Novo orçamento</h1>
          <p className="muted">Escolha o cliente, busque os produtos e confira o total.</p>
        </div>
      </div>
      <NewOrderForm
        clients={clients}
        products={products}
        showMargin={canPrice}
        canEditPrice={canPrice}
        canSetCommission={can(access, "financeiro")}
        defaultSeller={user.name || ""}
      />
    </>
  );
}
