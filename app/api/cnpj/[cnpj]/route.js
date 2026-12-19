import { getUser } from "@/lib/auth";
import { cnpjResponseHeaders, lookupCnpj } from "@/lib/cnpj-lookup";

export const dynamic = "force-dynamic";

/**
 * GET /api/cnpj/[cnpj] — dados públicos da empresa na Receita Federal (autenticado).
 * O navegador nunca chama os provedores direto: BrasilAPI → Minha Receita → CNPJ.ws
 * em cascata (4 s por provedor) com cache de 24 h (lib/cnpj-lookup.js).
 */
export async function GET(_request, { params }) {
  const user = await getUser();
  if (!user) {
    return Response.json(
      { ok: false, error: "Faça login para consultar CNPJ." },
      { status: 401, headers: cnpjResponseHeaders(401) }
    );
  }

  const { cnpj } = await params;
  const result = await lookupCnpj(decodeURIComponent(String(cnpj || "")));
  return Response.json(
    { ...result.body, ...(result.status === 200 ? { cached: Boolean(result.cached) } : {}) },
    { status: result.status, headers: cnpjResponseHeaders(result.status) }
  );
}
