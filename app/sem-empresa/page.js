import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { FlowStatusScreen } from "@/components/flow-status-screen";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Nenhuma empresa vinculada — Gumô Flow",
};

export default async function SemEmpresaPage() {
  if (!(await getUser())) redirect("/login");

  return (
    <FlowStatusScreen
      eyebrow="Acesso sem empresa"
      title="Nenhuma empresa vinculada"
      description="Seu login está ativo, mas ainda não há nenhuma empresa ligada a ele (ou a empresa foi arquivada). Peça ao administrador da sua empresa para enviar um convite, ou fale com o suporte Gumô."
      primaryAction={{ href: "/conta", label: "Ver minha conta" }}
      secondaryAction={{ href: "/login", label: "← Voltar para o login" }}
      detail="Suporte: suporte@gumovibetech.com.br"
    />
  );
}
