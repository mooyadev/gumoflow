import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { ForgotPasswordClient } from "./forgot-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Esqueci minha senha — Gumô Flow",
  description: "Solicite um link seguro para redefinir sua senha no Gumô Flow.",
};

export default async function EsqueciSenhaPage() {
  if (await getUser()) redirect("/pedidos");
  return <ForgotPasswordClient />;
}
