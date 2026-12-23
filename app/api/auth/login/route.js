import { NextResponse } from "next/server";
import { getSessionSecret } from "@/lib/auth";
import { handleEmailLogin } from "@/lib/auth-email";
import {
  getClientIp,
  getSessionCookieOptions,
  isSecureRequest,
  SESSION_COOKIE,
} from "@/lib/auth-session-core";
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
    const sessionSecret = await getSessionSecret();
    const clientIp = getClientIp(request);

    const result = await handleEmailLogin({
      db,
      email: body?.email,
      password: body?.password,
      clientIp,
      sessionSecret,
    });

    const headers = { "Cache-Control": "no-store, max-age=0" };
    if (result.retryAfterSec) {
      headers["Retry-After"] = String(result.retryAfterSec);
    }

    const response = NextResponse.json(result.body, { status: result.status, headers });

    if (result.status === 200 && result.session?.cookieValue) {
      const secure = process.env.NODE_ENV === "production" || isSecureRequest(request);
      response.cookies.set(
        SESSION_COOKIE,
        result.session.cookieValue,
        getSessionCookieOptions({ secure }),
      );
    }

    return response;
  } catch (error) {
    reportServerError(error, { route: "/api/auth/login", method: "POST", headers: request.headers });
    return NextResponse.json(
      { error: "Não foi possível processar o login agora. Tente novamente." },
      { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}
