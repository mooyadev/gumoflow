import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth";
import { getDB } from "@/lib/db";
import { updateTeamMember } from "@/lib/team";

export const dynamic = "force-dynamic";

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

// Muda o perfil ou liga/desliga o acesso de uma pessoa na empresa informada (não a do
// cookie: outra aba pode ter trocado de empresa). updateTeamMember confere no banco se
// quem pede pode fazer isso nela e devolve 403 quando não pode.
export async function PATCH(request, { params }) {
  const user = await getUser();
  if (!user) return json({ ok: false, error: "Faça login para continuar." }, 401);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Envio inválido." }, 400);
  }

  const { userId } = await params;
  const result = await updateTeamMember(await getDB(), {
    actorId: user.id,
    companyId: body?.companyId,
    userId,
    role: body?.role,
    permissions: body?.permissions,
    active: body?.active,
  });
  if (result.status === 200) revalidatePath("/", "layout");
  return json(result.body, result.status);
}
