import { getCloudflareContext } from "@opennextjs/cloudflare";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { getPhotoBucket, loadProductPhoto } from "@/lib/product-photo-store";

export const runtime = "nodejs";

async function bucket() {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return getPhotoBucket(env);
  } catch {
    return null;
  }
}

export async function GET(request, { params }) {
  const user = await requireUser();
  const [company, resolvedParams] = await Promise.all([requireCompany(user.id), params]);

  const productId = Number(resolvedParams?.id);
  if (!Number.isInteger(productId)) return new Response("Produto inválido", { status: 400 });

  // Foto no R2 (chave por conteúdo) ou BLOB no D1, sempre da empresa ativa.
  const photo = await loadProductPhoto({
    db: await getDB(),
    bucket: await bucket(),
    companyId: company.id,
    productId,
  });
  if (!photo) return new Response("Foto não encontrada", { status: 404 });

  const etag = photo.hash ? `"${photo.hash.slice(0, 32)}"` : `W/"prod-${productId}-${photo.updatedAt || "1"}"`;
  // A URL da tela leva ?v=<versão>: com ela, o navegador guarda a foto por 1 ano.
  const versioned = new URL(request.url).searchParams.has("v");
  const cacheHeaders = {
    "Cache-Control": versioned ? "private, max-age=31536000, immutable" : "private, max-age=3600",
    ETag: etag,
  };

  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: cacheHeaders });
  }

  return new Response(photo.bytes, {
    headers: {
      "Content-Type": photo.mime || "image/jpeg",
      "X-Content-Type-Options": "nosniff",
      ...cacheHeaders,
    },
  });
}
