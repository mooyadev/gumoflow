import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { normalizeCatalogOptions } from "@/lib/catalog-export";
import { pdfResponse, renderCatalogPdf } from "@/lib/catalog-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Catálogo em PDF da empresa ativa. `?download=1` baixa; senão abre no navegador.
export async function GET(request) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const { searchParams } = new URL(request.url);

  const checked = normalizeCatalogOptions(searchParams);
  if (!checked.ok) return new Response(checked.error, { status: 400 });

  const result = await renderCatalogPdf({ companyId: company.id, options: checked.options, request });
  return pdfResponse(result, { download: searchParams.get("download") === "1" });
}
