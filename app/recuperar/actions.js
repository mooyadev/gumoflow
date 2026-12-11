"use server";

import { redirect } from "next/navigation";
import { get, run } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/password";
import { normalizeRecoveryCode } from "@/lib/recovery";

// Troca a senha com o e-mail e o código de recuperação, sem precisar da senha antiga.
export async function recoverPassword(formData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const code = normalizeRecoveryCode(formData.get("code"));
  const password = String(formData.get("password") ?? "");

  if (password.length < 8) {
    redirect(`/recuperar?erro=curta&email=${encodeURIComponent(email)}`);
  }

  const user = await get("SELECT id, recovery_hash FROM users WHERE email = ?", [email]);

  // A mesma mensagem para e-mail errado e código errado não revela quem tem conta.
  if (!user?.recovery_hash || !(await verifyPassword(code, user.recovery_hash))) {
    redirect(`/recuperar?erro=1&email=${encodeURIComponent(email)}`);
  }

  await run("UPDATE users SET password_hash = ? WHERE id = ?", [
    await hashPassword(password),
    user.id,
  ]);
  await run("DELETE FROM sessions WHERE user_id = ?", [user.id]);

  redirect("/login?ok=senha");
}
