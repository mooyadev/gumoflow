import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getUser } from "@/lib/auth";
import { lookupCnpj } from "@/lib/cnpj-lookup";
import { placesResponseHeaders, searchPlacesPhone } from "@/lib/google-places";

export const dynamic = "force-dynamic";

async function workerEnv() {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return env || {};
  } catch {
    return {};
  }
}

/**
 * POST /api/cnpj/[cnpj]/google-places — telefone comercial no Google Maps (autenticado),
 * só sob demanda (botão "Buscar telefone comercial (Google Maps)").
 *
 * - A busca é montada no servidor a partir dos dados públicos da Receita (nome + cidade/UF):
 *   a rota não aceita texto livre, então não vira proxy genérico do Places.
 * - `GOOGLE_PLACES_API_KEY` é secret do Worker; trava global de 30 consultas/dia em D1.
 * - O resultado do Places NUNCA é gravado (D1/KV/Cache API) e sai com `Cache-Control: no-store`.
 */
export async function POST(_request, { params }) {
  const headers = placesResponseHeaders();
  const user = await getUser();
  if (!user) {
    return Response.json({ ok: false, error: "Faça login para buscar no Google Maps." }, { status: 401, headers });
  }

  const { cnpj } = await params;
  const company = await lookupCnpj(decodeURIComponent(String(cnpj || "")));
  if (company.status !== 200) {
    return Response.json(company.body, { status: company.status, headers });
  }

  const env = await workerEnv();
  const result = await searchPlacesPhone(company.body.data, {
    apiKey: env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_PLACES_API_KEY || "",
    db: env.DB || null,
  });
  return Response.json(result.body, { status: result.status, headers });
}
