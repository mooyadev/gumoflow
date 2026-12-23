import { NextResponse } from "next/server";
import { handleForgotPassword } from "@/lib/auth-email";
import { getClientIp, getRequestOrigin } from "@/lib/auth-session-core";
import { getDB } from "@/lib/db";
import { reportServerError } from "@/lib/report-error";

export const dynamic = "force-dynamic";

export async function POST(request) {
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
    const clientIp = getClientIp(request);

    const result = await handleForgotPassword({
      db,
      email: body?.email,
      origin,
      clientIp,
    });

    const headers = { "Cache-Control": "no-store, max-age=0" };
    if (result.retryAfterSec) {
      headers["Retry-After"] = String(result.retryAfterSec);
    }

    return NextResponse.json(result.body, { status: result.status, headers });
  } catch (error) {
    reportServerError(error, { route: "/api/auth/forgot-password", method: "POST", headers: request.headers });
    return NextResponse.json(
      { error: "Não foi possível processar a solicitação agora. Tente novamente." },
      { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}
