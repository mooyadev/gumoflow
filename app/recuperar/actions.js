"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { handleRecoveryCodeReset } from "@/lib/auth-email";
import { getClientIp } from "@/lib/auth-session-core";
import { getDB } from "@/lib/db";
import { normalizeRecoveryCode } from "@/lib/recovery";

// Troca a senha com o e-mail e o código de recuperação, sem precisar da senha antiga.
// Rate limit por e-mail+IP, global por e-mail e por IP; só contas ativas.
export async function recoverPassword(formData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const code = normalizeRecoveryCode(formData.get("code"));
  const password = String(formData.get("password") ?? "");

  const result = await handleRecoveryCodeReset({
    db: await getDB(),
    email,
    code,
    password,
    clientIp: getClientIp({ headers: await headers() }),
  });

  if (result.status !== 200) {
    // A mesma mensagem para e-mail errado, conta inativa e código errado não revela quem tem conta.
    redirect(`/recuperar?erro=${result.error}&email=${encodeURIComponent(email)}`);
  }

  redirect("/login?ok=senha");
}
