// Gera o catálogo em PDF de uma empresa (servidor): carrega produtos, preço, fotos
// (R2/D1 ou public/) e logo, e chama o layout puro (lib/catalog-pdf-layout.js).
import { getDB, get } from "@/lib/db";
import { catalogFileName, loadCatalogProducts } from "@/lib/catalog-export";
import { buildCatalogPdf } from "@/lib/catalog-pdf-layout";
import { todayInSaoPaulo, formatIsoDateBr } from "@/lib/order-commercial";
import { loadPhotos } from "@/lib/order-pdf";

/** → { ok: true, pdf, fileName, count, client } | { ok: false, status, error } */
export async function renderCatalogPdf({ companyId, options, request }) {
  const db = await getDB();
  const loaded = await loadCatalogProducts(db, { companyId, options });
  if (!loaded.ok) return { ok: false, status: 400, error: loaded.error };
  if (loaded.products.length === 0) {
    return { ok: false, status: 404, error: "Nenhum produto com esses filtros." };
  }

  const items = loaded.products.map((p) => ({ product_id: p.id, has_image: p.has_image, image_url: p.image_url }));
  const photos = await loadPhotos(items, request, companyId);

  const row = await get("SELECT name, cnpj, whatsapp, mime, logo FROM companies WHERE id = ?", [companyId]);
  const company = {
    name: row?.name || "",
    cnpj: row?.cnpj || "",
    whatsapp: row?.whatsapp || "",
    logo: row?.logo
      ? {
          bytes: row.logo instanceof ArrayBuffer ? new Uint8Array(row.logo) : Uint8Array.from(row.logo),
          type: row.mime || "image/png",
        }
      : null,
  };

  const today = todayInSaoPaulo();
  const { bytes } = await buildCatalogPdf({
    company,
    products: loaded.products,
    photos,
    options,
    clientName: loaded.client?.name ?? "",
    generatedAt: formatIsoDateBr(today),
  });
  return {
    ok: true,
    pdf: bytes,
    fileName: catalogFileName(company.name, today),
    count: loaded.products.length,
    client: loaded.client,
  };
}

export function pdfResponse(result, { download = false } = {}) {
  if (!result.ok) {
    return new Response(result.error, { status: result.status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return new Response(result.pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${result.fileName}"`,
      "Cache-Control": "no-store",
      "X-Catalog-Items": String(result.count),
    },
  });
}
