import { publicImageResponse } from "@/lib/catalogo-online";
import { getDB } from "@/lib/db";
import { loadPublicOrderLogo } from "@/lib/share-link";

export const runtime = "nodejs";

// Logo da loja para a prévia do link do orçamento. Link vencido ou revogado: 404.
export async function GET(_request, { params }) {
  const { token } = await params;
  return publicImageResponse(await loadPublicOrderLogo(await getDB(), token));
}
