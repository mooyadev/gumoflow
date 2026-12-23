import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { handleAuthInvite } from "@/lib/auth-email";
import { getRequestOrigin } from "@/lib/auth-session-core";
import { getActiveCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { reportServerError } from "@/lib/report-error";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";

export const dynamic = "force-dynamic";

export async function POST(request) {
  const actor = await getUser();
  if (!actor) {
    return NextResponse.json(
      { error: "Autenticação obrigatória." },
      { status: 401, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Payload JSON inválido." },
      { status: 400, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  try {
    const db = await getDB();
    const origin = getRequestOrigin(request);

    let companyId = Number(body?.companyId) > 0 ? Number(body.companyId) : null;
    let actorAccess = null;

    if (!actor.isOwner) {
      if (!companyId) {
        const active = await getActiveCompany(actor.id);
        companyId = active?.id ?? null;
      }
      actorAccess = await getCompanyAccess(actor, companyId);
    }

    const result = await handleAuthInvite({
      db,
      actor,
      email: body?.email,
      name: body?.name,
      companyId,
      companyName: body?.companyName,
      canManageTargetCompany: can(actorAccess, "equipe"),
      actorAccess,
      role: body?.role,
      permissions: body?.permissions,
      origin,
    });

    return NextResponse.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    reportServerError(error, { route: "/api/auth/invite", method: "POST", headers: request.headers });
    return NextResponse.json(
      { error: "Não foi possível enviar o convite agora. Tente novamente." },
      { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}
