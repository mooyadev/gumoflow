import { getDB } from "@/lib/db";
import { findCatalogLink } from "@/lib/catalog-export";
import { pdfResponse, renderCatalogPdf } from "@/lib/catalog-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Link leve do catálogo: a mensagem do WhatsApp leva só o link; o PDF é gerado na
// hora com os preços atuais. Expira em 30 dias; empresa arquivada não responde.
export async function GET(request, { params }) {
  const { token } = await params;
  const link = await findCatalogLink(await getDB(), token);
  if (!link) {
    return new Response("Catálogo não encontrado ou expirado. Peça um link novo à loja.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const result = await renderCatalogPdf({ companyId: link.companyId, options: link.options, request });
  return pdfResponse(result, { download: new URL(request.url).searchParams.get("download") === "1" });
}
