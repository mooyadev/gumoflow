import { notFound } from "next/navigation";
import { getDB } from "@/lib/db";
import { loadCompanyBySlug, loadPublicProducts } from "@/lib/catalogo-online";
import { CLIENT_PAGE_METADATA } from "@/lib/pwa-install";
import { VitrinePage } from "./vitrine-page";
import "./loja.css";

export const metadata = {
  ...CLIENT_PAGE_METADATA,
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
    // "Sob consulta": preço e faixas nem saem do servidor.
    exibirPreco: company.catalogoExibirPreco,
    slug: company.slug,
  });

  // Dados serializados para o Client Component — sem dados sensíveis.
  const companyData = {
    name: company.name,
    whatsapp: company.whatsapp,
    logoUrl: company.logoUrl,
    catalogoExibirPreco: company.catalogoExibirPreco,
  };

  return (
    <VitrinePage
      company={companyData}
      products={products}
      slug={company.slug}
    />
  );
}
