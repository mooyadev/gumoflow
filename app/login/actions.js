"use server";

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE } from "@/lib/auth";
import { run, get } from "@/lib/db";
import { verifyPassword } from "@/lib/password";

const THIRTY_DAYS = 60 * 60 * 24 * 30;

export async function login(formData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  const user = await get("SELECT id, password_hash FROM users WHERE email = ?", [email]);

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    redirect(`/login?erro=1&email=${encodeURIComponent(email)}`);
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

  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: THIRTY_DAYS,
    secure: process.env.NODE_ENV === "production",
  });

  redirect("/pedidos");
}

export async function logout() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await run("DELETE FROM sessions WHERE token = ?", [token]);
    store.delete(SESSION_COOKIE);
  }
  redirect("/login");
}
