import { cache } from "react";
import { notFound } from "next/navigation";
import { getRequestOrigin } from "@/lib/auth-session-core";
import { getDB } from "@/lib/db";
import { loadCompanyBySlug, loadPublicProducts } from "@/lib/catalogo-online";
import { CLIENT_PAGE_METADATA } from "@/lib/pwa-install";
import { buildStorePreview } from "@/lib/share-preview";
import { VitrinePage } from "./vitrine-page";
import "./loja.css";

// A mesma consulta serve à prévia do link e à página.
const loadStore = cache(async (slug) => loadCompanyBySlug(await getDB(), slug));

export async function generateMetadata({ params }) {
  const company = await loadStore((await params).slug);
  return {
    ...CLIENT_PAGE_METADATA,
    ...(company ? buildStorePreview({ company, origin: getRequestOrigin(null) }) : {}),
    robots: { index: false, follow: false },
  };
}

export default async function LojaPage({ params }) {
  const { slug } = await params;
  if (!slug) notFound();

  const db = await getDB();
  const company = await loadStore(slug);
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
