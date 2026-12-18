"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionSecret, SESSION_COOKIE } from "@/lib/auth";
import { handleEmailLogin } from "@/lib/auth-email";
import {
  extractSessionToken,
  getClientIp,
  getSessionCookieOptions,
  hashSessionToken,
} from "@/lib/auth-session-core";
import { getDB, run } from "@/lib/db";

export async function login(formData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  const db = await getDB();
  const sessionSecret = await getSessionSecret();
  const result = await handleEmailLogin({
    db,
    email,
    password,
    clientIp: getClientIp({ headers: await headers() }),
    sessionSecret,
  });

  if (result.status === 429) {
    redirect("/login?erro=rate_limit");
  }

  if (result.status !== 200 || !result.session?.cookieValue) {
    redirect("/login?erro=1");
  }

  (await cookies()).set(
    SESSION_COOKIE,
    result.session.cookieValue,
    getSessionCookieOptions({ secure: process.env.NODE_ENV === "production" }),
  );

  redirect("/pedidos");
}

export async function logout() {
  const store = await cookies();
  const cookieValue = store.get(SESSION_COOKIE)?.value;
  if (cookieValue) {
    const sessionSecret = await getSessionSecret();
    const rawToken = await extractSessionToken(cookieValue, sessionSecret);
    if (rawToken) {
      await run("DELETE FROM sessions WHERE token = ?", [await hashSessionToken(rawToken)]);
    }
    store.delete(SESSION_COOKIE);
  }
  redirect("/login");
}
