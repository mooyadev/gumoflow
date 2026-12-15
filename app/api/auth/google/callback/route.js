import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth";
import { get, run } from "@/lib/db";

const THIRTY_DAYS = 60 * 60 * 24 * 30;

export async function GET(request) {
  const url = new URL(request.url);
  const origin = url.origin;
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

    // Segurança B2B: só permite login de e-mails já cadastrados na tabela users do D1
    const user = await get("SELECT id FROM users WHERE lower(email) = ?", [email]);
    if (!user) {
      return NextResponse.redirect(new URL("/login?erro=google_sem_conta", origin));
    }

    await run("DELETE FROM sessions WHERE expires_at <= datetime('now')");

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + THIRTY_DAYS * 1000)
      .toISOString()
      .replace("T", " ")
      .slice(0, 19);

    await run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", [
      token,
      user.id,
      expiresAt,
    ]);

    const response = NextResponse.redirect(new URL("/pedidos", origin));
    response.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: THIRTY_DAYS,
      secure: process.env.NODE_ENV === "production",
    });
    return response;
  } catch {
    return NextResponse.redirect(new URL("/login?erro=google", origin));
  }
}
