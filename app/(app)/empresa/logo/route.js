import { requireUser } from "@/lib/auth";
import { canAccessCompany, getActiveCompany } from "@/lib/company";
import { get } from "@/lib/db";

export const runtime = "nodejs";

// Serve a logo da empresa ativa ou de uma empresa do login (?id=).
export async function GET(request) {
  const user = await requireUser();

  const requested = Number(new URL(request.url).searchParams.get("id"));
  let companyId = null;

  if (Number.isInteger(requested) && requested > 0) {
    const own = await canAccessCompany(user.id, requested);
    companyId = own?.id ?? null;
  } else {
    const active = await getActiveCompany(user.id);
    companyId = active?.id ?? null;
  }

  if (!companyId) return new Response("Logo não encontrada", { status: 404 });

  const row = await get("SELECT mime, logo FROM companies WHERE id = ?", [companyId]);
  if (!row || !row.logo) return new Response("Logo não encontrada", { status: 404 });

  // O D1 devolve o BLOB como uma lista de bytes.
  const bytes = row.logo instanceof ArrayBuffer ? new Uint8Array(row.logo) : Uint8Array.from(row.logo);

  return new Response(bytes, {
    headers: {
      "Content-Type": row.mime || "image/png",
      "Cache-Control": "private, max-age=60",
    },
  });
}
