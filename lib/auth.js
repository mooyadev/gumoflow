import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { extractSessionToken, hashSessionToken, SESSION_COOKIE } from "./auth-session-core";
import { get } from "./db";
import { getCloudflareEnv } from "./gumo-ia";

export async function getSessionSecret() {
  const cfEnv = await getCloudflareEnv();
  const fromCf = cfEnv?.SESSION_SECRET;
  if (fromCf !== undefined && fromCf !== null && String(fromCf).trim().length > 0) {
    return String(fromCf).trim();
  }
  const fromProc = process.env?.SESSION_SECRET;
  if (fromProc !== undefined && fromProc !== null && String(fromProc).trim().length > 0) {
    return String(fromProc).trim();
  }
  return "";
}

export const getUser = cache(async function getUser() {
  const store = await cookies();
  const cookieValue = store.get(SESSION_COOKIE)?.value;
  if (!cookieValue) return null;

  const sessionSecret = await getSessionSecret();
  const token = await extractSessionToken(cookieValue, sessionSecret);
  if (!token) return null;

  const user = await get(
    `SELECT u.id, u.name, u.email, u.is_owner, u.active, u.theme_mode
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > datetime('now')`,
    // `sessions.token` guarda o hash SHA-256 do token do cookie (v1.6.5).
    [await hashSessionToken(token)],
  );
  if (!user || user.active === 0) return null;
  return { ...user, isOwner: Boolean(user.is_owner), themePref: user.theme_mode || "" };
});

export async function requireUser() {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

export { SESSION_COOKIE };
