import { NextResponse } from "next/server";
import { handleResetPassword } from "@/lib/auth-email";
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
    const result = await handleResetPassword({
      db,
      token: body?.token,
      password: body?.password,
    });

    return NextResponse.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    reportServerError(error, { route: "/api/auth/reset-password", method: "POST", headers: request.headers });
    return NextResponse.json(
      { error: "Não foi possível redefinir a senha agora. Tente novamente." },
      { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}
