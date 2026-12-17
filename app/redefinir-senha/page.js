import { ResetPasswordClient } from "./reset-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Redefinir senha — Gumô Flow",
  description: "Defina uma nova senha segura para sua conta no Gumô Flow.",
};

export default async function RedefinirSenhaPage({ searchParams }) {
  const params = await searchParams;
  const token = typeof params?.token === "string" ? params.token : "";
  return <ResetPasswordClient token={token} />;
}
