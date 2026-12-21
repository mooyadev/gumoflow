import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, get } from "@/lib/db";
import CatalogExportForm from "./export-form";

export const metadata = { title: "Exportar catálogo — Gumô Flow" };

export default async function CatalogExportPage() {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  // Só o necessário para a prévia instantânea (categoria e se tem estoque).
  const [products, clients, info] = await Promise.all([
    all(
      `SELECT COALESCE(NULLIF(TRIM(category), ''), 'Geral') AS category, CASE WHEN stock > 0 THEN 1 ELSE 0 END AS stock
         FROM products
        WHERE company_id = ? AND active = 1`,
      [company.id],
    ),
    all("SELECT id, name, phone FROM clients WHERE company_id = ? AND active = 1 ORDER BY name LIMIT 1000", [company.id]),
    get("SELECT whatsapp, CASE WHEN logo IS NOT NULL THEN 1 ELSE 0 END AS has_logo FROM companies WHERE id = ?", [company.id]),
  ]);

  const counts = new Map();
  for (const product of products) {
    const key = product.category;
    const entry = counts.get(key.toLowerCase()) ?? { name: key, total: 0, inStock: 0 };
    entry.total += 1;
    entry.inStock += Number(product.stock) > 0 ? 1 : 0;
    counts.set(key.toLowerCase(), entry);
  }
  const categories = [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  return (
    <>
      <Link href="/catalogo" className="back">
        ← Catálogo
      </Link>
      <div className="page-head">
        <div>
          <h1>Exportar catálogo</h1>
          <p className="muted">PDF pronto para mandar no WhatsApp, com os filtros e o preço que você escolher.</p>
        </div>
      </div>
      <CatalogExportForm
        companyName={company.name || ""}
        products={products.map((p) => ({ category: p.category, stock: Number(p.stock) }))}
        categories={categories}
        clients={clients.map((c) => ({ id: Number(c.id), name: c.name, phone: c.phone || "" }))}
        hasWhatsapp={Boolean(String(info?.whatsapp ?? "").trim())}
        hasLogo={Number(info?.has_logo) === 1}
      />
    </>
  );
}
