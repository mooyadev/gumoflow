import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSessionSecret, SESSION_COOKIE } from "@/lib/auth";
import {
  createD1Session,
  getOAuthRequestOrigin,
  getSessionCookieOptions,
  isSecureRequest,
} from "@/lib/auth-session-core";
import { get, getDB, run } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const url = new URL(request.url);
  const origin = getOAuthRequestOrigin(request);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(new URL("/login?erro=google_config", origin));
  }

  const cookieStore = await cookies();
  const expectedState = cookieStore.get("gumo_oauth_state")?.value;
  cookieStore.delete("gumo_oauth_state");

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(new URL("/login?erro=google", origin));
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(new URL("/login?erro=google", origin));
    }

    const tokenData = await tokenRes.json();
    const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!userRes.ok) {
      return NextResponse.redirect(new URL("/login?erro=google", origin));
    }

    const profile = await userRes.json();
    const email = String(profile.email || "").trim().toLowerCase();

    if (!email || profile.email_verified === false) {
      return NextResponse.redirect(new URL("/login?erro=google", origin));
    }

    // Segurança B2B: só permite login de e-mails já cadastrados e ativos na tabela users do D1
    const user = await get(
      "SELECT id, password_hash, auth_provider, active FROM users WHERE lower(email) = ?",
      [email],
    );
    if (!user || user.active === 0) {
      return NextResponse.redirect(new URL("/login?erro=google_sem_conta", origin));
    }

    const hasPassword = Boolean(user.password_hash && String(user.password_hash).trim());
    const nextProvider = hasPassword ? "both" : "google";
    if (user.auth_provider !== nextProvider) {
      await run("UPDATE users SET auth_provider = ? WHERE id = ?", [nextProvider, user.id]);
    }

    const db = await getDB();
    const sessionSecret = await getSessionSecret();
    const session = await createD1Session(db, user.id, { sessionSecret });
    const secure = process.env.NODE_ENV === "production" || isSecureRequest(request);

    const response = NextResponse.redirect(new URL("/pedidos", origin));
    response.cookies.set(
      SESSION_COOKIE,
      session.cookieValue,
      getSessionCookieOptions({ secure }),
    );
    return response;
  } catch {
    return NextResponse.redirect(new URL("/login?erro=google", origin));
  }
}
