import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSessionSecret, SESSION_COOKIE } from "@/lib/auth";
import {
  getOAuthRequestOrigin,
  getSessionCookieOptions,
  isSecureRequest,
} from "@/lib/auth-session-core";
import { getDB } from "@/lib/db";
import {
  handleMicrosoftCallback,
  MICROSOFT_LOGIN_ERRORS,
  MICROSOFT_STATE_COOKIE,
  MICROSOFT_VERIFIER_COOKIE,
} from "@/lib/oauth-microsoft";
import { getMicrosoftEnv } from "@/lib/oauth-microsoft-env";

export const dynamic = "force-dynamic";

// GET /api/auth/microsoft/callback — valida state + PKCE, troca o code e cria a sessão D1.
export async function GET(request) {
  const url = new URL(request.url);
  const origin = getOAuthRequestOrigin(request);

  const cookieStore = await cookies();
  const expectedState = cookieStore.get(MICROSOFT_STATE_COOKIE)?.value;
  const codeVerifier = cookieStore.get(MICROSOFT_VERIFIER_COOKIE)?.value;
  // Uso único: os cookies do fluxo são apagados em qualquer resultado.
  cookieStore.delete(MICROSOFT_STATE_COOKIE);
  cookieStore.delete(MICROSOFT_VERIFIER_COOKIE);

  try {
    const env = await getMicrosoftEnv();
    const sessionSecret = await getSessionSecret();
    const result = await handleMicrosoftCallback({
      db: env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET ? await getDB() : null,
      env,
      origin,
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      expectedState,
      codeVerifier,
      providerError: url.searchParams.get("error") || "",
      sessionSecret,
    });

    const response = NextResponse.redirect(new URL(result.redirectPath, origin));
    if (result.session) {
      const secure = process.env.NODE_ENV === "production" || isSecureRequest(request);
      response.cookies.set(
        SESSION_COOKIE,
        result.session.cookieValue,
        getSessionCookieOptions({ secure }),
      );
    }
    return response;
  } catch {
    return NextResponse.redirect(new URL(MICROSOFT_LOGIN_ERRORS.generic, origin));
  }
}
