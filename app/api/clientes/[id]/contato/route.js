import { getUser } from "@/lib/auth";
import { getActiveCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { registerClientContact } from "@/lib/inactive-clients";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// Registra o contato pelo WhatsApp. É uma rota (e não Server Action) para o navegador
// concluir o envio com `keepalive` mesmo quando o celular já trocou para o WhatsApp.
export async function POST(_request, { params }) {
  const user = await getUser();
  if (!user) return json({ ok: false, error: "Faça login para continuar." }, 401);
  const company = await getActiveCompany(user.id);
  if (!company) return json({ ok: false, error: "Nenhuma empresa ativa." }, 403);

  const { id } = await params;
  const result = await registerClientContact(await getDB(), { companyId: company.id, clientId: id });
  return result.ok ? json({ ok: true }) : json({ ok: false, error: "Cliente não encontrado." }, 404);
}
