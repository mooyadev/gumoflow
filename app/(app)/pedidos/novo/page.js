import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all } from "@/lib/db";
import NewOrderForm from "./new-order-form";

export const metadata = { title: "Novo orçamento — Gumô Flow" };

export default async function NewOrderPage() {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const clients = await all(
    "SELECT id, name FROM clients WHERE company_id = ? AND active = 1 ORDER BY name",
    [company.id],
  );
  const products = await all(
    `SELECT p.id, p.name, p.code, p.category, p.unit, p.price_cents, p.stock, p.image_url,
            EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = p.id) AS has_image
       FROM products p
      WHERE p.company_id = ? AND p.active = 1
      ORDER BY p.name`,
    [company.id],
  );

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
      <NewOrderForm clients={clients} products={products} />
    </>
  );
}
