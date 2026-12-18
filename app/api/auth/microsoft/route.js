import { NextResponse } from "next/server";
import { getOAuthRequestOrigin, isSecureRequest } from "@/lib/auth-session-core";
import {
  buildMicrosoftAuthStart,
  getMicrosoftCookieOptions,
  MICROSOFT_LOGIN_ERRORS,
  MICROSOFT_STATE_COOKIE,
  MICROSOFT_VERIFIER_COOKIE,
} from "@/lib/oauth-microsoft";
import { getMicrosoftEnv } from "@/lib/oauth-microsoft-env";

export const dynamic = "force-dynamic";

// GET /api/auth/microsoft — inicia o OAuth 2.0 da Microsoft (state + PKCE S256).
export async function GET(request) {
  // Mesma origem dinâmica do Google OAuth: o redirect_uri precisa ser idêntico na troca do código.
  const origin = getOAuthRequestOrigin(request);

  try {
    const env = await getMicrosoftEnv();
    const start = await buildMicrosoftAuthStart({ origin, env });
    if (!start.ok) {
      return NextResponse.redirect(new URL(start.redirectPath, origin));
    }

    const secure = process.env.NODE_ENV === "production" || isSecureRequest(request);
    const cookieOptions = getMicrosoftCookieOptions({ secure });
    const response = NextResponse.redirect(start.authUrl);
    response.cookies.set(MICROSOFT_STATE_COOKIE, start.state, cookieOptions);
    response.cookies.set(MICROSOFT_VERIFIER_COOKIE, start.codeVerifier, cookieOptions);
    return response;
  } catch {
    return NextResponse.redirect(new URL(MICROSOFT_LOGIN_ERRORS.generic, origin));
  }
}
