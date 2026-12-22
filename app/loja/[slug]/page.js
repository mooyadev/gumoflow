import { notFound } from "next/navigation";
import { getDB } from "@/lib/db";
import { loadCompanyBySlug, loadPublicProducts } from "@/lib/catalogo-online";
import { VitrinePage } from "./vitrine-page";

export const metadata = {
  robots: { index: false, follow: false },
};

export default async function LojaPage({ params }) {
  const { slug } = await params;
  if (!slug) notFound();

  const db = await getDB();
  const company = await loadCompanyBySlug(db, slug);
  if (!company) notFound();

  const products = await loadPublicProducts(db, company.id, {
    ocultarSemEstoque: company.catalogoOcultarSemEstoque,
  });

  // Dados serializados para o Client Component — sem dados sensíveis.
  const companyData = {
    id: company.id,
    name: company.name,
    whatsapp: company.whatsapp,
    hasLogo: company.hasLogo,
    catalogoExibirPreco: company.catalogoExibirPreco,
    slug: company.slug,
  };

  return (
    <VitrinePage
      company={companyData}
      products={products}
      slug={slug}
    />
  );
}
