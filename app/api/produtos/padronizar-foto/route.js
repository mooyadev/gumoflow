import { aiResponse, readPhotoAiRequest } from "@/lib/product-ai-request";
import { standardizeProductPhoto } from "@/lib/product-ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Etapa 1 — "Removendo fundo…": foto de estúdio, fundo #FFFFFF 1:1, rótulo preservado.
// Não grava nada: a pessoa aprova (ou não) na prévia Antes vs. Depois.
export async function POST(request) {
  const input = await readPhotoAiRequest(request);
  if (!input.ok) return input.response;

  const result = await standardizeProductPhoto(input.db, {
    companyId: input.company.id,
    userEmail: input.user.email,
    bytes: input.bytes,
    mime: input.mime,
    env: null,
    modelEnv: input.env,
  });
  return aiResponse(result, result.ok ? { image: result.image, mime: result.mime } : {}, {
    request,
    route: "/api/produtos/padronizar-foto",
  });
}
