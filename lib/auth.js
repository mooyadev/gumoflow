import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { get } from "./db";

const COOKIE = "session";

export const getUser = cache(async function getUser() {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  const user = await get(
    `SELECT u.id, u.name, u.email, u.is_owner
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > datetime('now')`,
    [token],
  );
  return user ? { ...user, isOwner: Boolean(user.is_owner) } : null;
});

export async function requireUser() {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

export const SESSION_COOKIE = COOKIE;
