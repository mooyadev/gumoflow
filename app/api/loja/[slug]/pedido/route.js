// POST /api/loja/[slug]/pedido — Endpoint público do catálogo online.
// Limita por IP e por loja, recalcula preços no servidor e cria o rascunho de
// orçamento com origin = 'catalogo_online' (lib/catalogo-pedido.js).
//
// Body JSON: { nome, whatsapp, empresaCnpj?, observacoes?, items: [{ productId, quantity }] }
// Resposta de sucesso: { ok: true, orderNumber, companyWhatsapp }
// Resposta de erro:    { ok: false, error }

import { getSessionSecret } from "@/lib/auth";
import { handleCatalogOrder } from "@/lib/catalogo-pedido";
import { getDB } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request, { params }) {
  const { slug } = await params;
  const { status, body, retryAfterSec } = await handleCatalogOrder(await getDB(), {
    slug,
    request,
    secret: await getSessionSecret(),
  });
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(retryAfterSec ? { "Retry-After": String(retryAfterSec) } : {}),
    },
  });
}
