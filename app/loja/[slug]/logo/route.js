import { loadStoreLogo, publicImageResponse } from "@/lib/catalogo-online";
import { getDB } from "@/lib/db";

export const runtime = "nodejs";

// Logo pública da loja ativa deste slug.
export async function GET(request, { params }) {
  const { slug } = await params;
  const logo = await loadStoreLogo(await getDB(), slug);
  return publicImageResponse(logo, { versioned: new URL(request.url).searchParams.has("v") });
}
