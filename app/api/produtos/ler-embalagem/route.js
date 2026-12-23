import { aiResponse, readPhotoAiRequest } from "@/lib/product-ai-request";
import { extractProductMetadata } from "@/lib/product-ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Etapa 2 — "Lendo embalagem…": sugestões editáveis (nome, descrição, marca, unidade
// e características) em texto limpo. A tela decide o que preencher; nada é gravado aqui.
export async function POST(request) {
  const input = await readPhotoAiRequest(request);
  if (!input.ok) return input.response;

  const result = await extractProductMetadata(input.db, {
    companyId: input.company.id,
    userEmail: input.user.email,
    bytes: input.bytes,
    mime: input.mime,
    env: null,
    modelEnv: input.env,
  });
  return aiResponse(result, result.ok ? { suggestions: result.suggestions } : {}, {
    request,
    route: "/api/produtos/ler-embalagem",
  });
}
