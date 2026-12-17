import { getDB } from "@/lib/db";
import { handleInternalAiUsageRequest } from "@/lib/internal-ai-usage";

export const dynamic = "force-dynamic";

export async function GET(request) {
  let db = null;
  try {
    db = await getDB();
  } catch {
    // Mesmo sem DB disponível, o handler validará o token antes de qualquer leitura.
  }

  const result = await handleInternalAiUsageRequest(request, { db });

  return Response.json(result.body, {
    status: result.status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
