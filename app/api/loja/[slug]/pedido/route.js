// POST /api/loja/[slug]/pedido — Endpoint público do catálogo online.
// Recebe o carrinho, verifica rate limit, recalcula preços no servidor e cria
// o rascunho de orçamento no Flow com origin = 'catalogo_online'.
//
// Body JSON: { nome, whatsapp, empresaCnpj?, observacoes?, items: [{ productId, quantity }] }
// Resposta de sucesso: { ok: true, orderNumber, companyWhatsapp }
// Resposta de erro:    { ok: false, error }

import { getDB } from "@/lib/db";
import { loadCompanyBySlug, createCatalogoDraft } from "@/lib/catalogo-online";
import { checkCatalogRateLimit, incrementCatalogRateLimit } from "@/lib/catalog-rate-limit";

export const runtime = "nodejs";

function getClientIp(request) {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export async function POST(request, { params }) {
  const { slug } = await params;
  const noStore = { "Cache-Control": "no-store", "Content-Type": "application/json" };

  if (!slug) {
    return Response.json({ ok: false, error: "Loja não encontrada." }, { status: 404, headers: noStore });
  }

  const db = await getDB();

  // Verifica rate limit antes de qualquer processamento.
  const ip = getClientIp(request);
  const rateLimitCheck = await checkCatalogRateLimit(db, slug, ip);
  if (!rateLimitCheck.allowed) {
    return Response.json(
      {
        ok: false,
        error: `Muitas tentativas. Tente novamente em ${rateLimitCheck.retryAfterMinutes} minuto(s).`,
      },
      { status: 429, headers: noStore },
    );
  }

  // Verifica se a loja existe e está ativa.
  const company = await loadCompanyBySlug(db, slug);
  if (!company) {
    return Response.json({ ok: false, error: "Loja não encontrada ou inativa." }, { status: 404, headers: noStore });
  }

  // Lê o body.
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Requisição inválida." }, { status: 400, headers: noStore });
  }

  // Incrementa o rate limit antes de processar (conta a tentativa mesmo se falhar).
  await incrementCatalogRateLimit(db, slug, ip);

  const result = await createCatalogoDraft(db, company.id, {
    nome: body?.nome,
    whatsapp: body?.whatsapp,
    empresaCnpj: body?.empresaCnpj,
    observacoes: body?.observacoes,
    items: body?.items,
  });

  if (!result.ok) {
    return Response.json({ ok: false, error: result.error }, { status: 400, headers: noStore });
  }

  return Response.json(
    {
      ok: true,
      orderNumber: result.orderNumber,
      companyWhatsapp: company.whatsapp || null,
    },
    { status: 200, headers: noStore },
  );
}
