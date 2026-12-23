import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth";
import { BACKUP_MAX_BYTES, handleRestoreRequest } from "@/lib/company-backup";
import { getActiveCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { reportServerError } from "@/lib/report-error";

export const dynamic = "force-dynamic";

const json = (body, status) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

// POST ?etapa=previa|aplicar&empresa=ID[&codigo=...&confirmo=1], com o arquivo no corpo.
// A prévia não grava nada; aplicar exige o código que ela devolveu para o mesmo arquivo.
export async function POST(request) {
  const user = await getUser();
  if (!user) return json({ ok: false, error: "Faça login para continuar." }, 401);
  // JSON obriga o navegador a pedir permissão antes de um envio vindo de outro site.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ ok: false, error: "Envio inválido." }, 415);
  }
  if (Number(request.headers.get("content-length")) > BACKUP_MAX_BYTES) {
    return json({ ok: false, error: "Arquivo muito grande. O limite é 15 MB." }, 413);
  }

  const query = new URL(request.url).searchParams;
  const company = await getActiveCompany(user.id);
  const result = await handleRestoreRequest(await getDB(), {
    userId: user.id,
    companyId: company?.id,
    pageCompanyId: query.get("empresa"),
    step: query.get("etapa"),
    token: query.get("codigo"),
    confirmed: query.get("confirmo") === "1",
    text: await request.text(),
  });
  if (result.status >= 500) {
    reportServerError(result.cause, { route: "/conta/backup/restaurar", method: "POST", headers: request.headers });
  }
  if (result.status === 200 && query.get("etapa") === "aplicar") revalidatePath("/", "layout");
  return json(result.body, result.status);
}
