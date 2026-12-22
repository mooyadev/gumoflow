import { getCloudflareContext } from "@opennextjs/cloudflare";
import { loadStoreProductPhoto, publicImageResponse } from "@/lib/catalogo-online";
import { getDB } from "@/lib/db";
import { getPhotoBucket } from "@/lib/product-photo-store";

export const runtime = "nodejs";

// Foto pública: só de produto à mostra na vitrine ativa deste slug.
export async function GET(request, { params }) {
  const { slug, id } = await params;
  const { env } = await getCloudflareContext({ async: true });
  const photo = await loadStoreProductPhoto(await getDB(), { bucket: getPhotoBucket(env), slug, productId: id });
  return publicImageResponse(photo, { versioned: new URL(request.url).searchParams.has("v") });
}
