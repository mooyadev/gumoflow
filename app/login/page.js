import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { LoginClient } from "./login-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Entrar — Gumô Flow",
  description: "Acesse o Gumô Flow para gerenciar orçamentos, catálogo e pedidos.",
};

export default async function LoginPage({ searchParams }) {
  if (await getUser()) redirect("/pedidos");

  const params = await searchParams;
  const errorCode = params?.erro ? String(params.erro) : null;
  const okCode = params?.ok ? String(params.ok) : null;

  return <LoginClient errorCode={errorCode} okCode={okCode} />;
}
