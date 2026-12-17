import { FlowStatusScreen } from "@/components/flow-status-screen";

export const metadata = {
  title: "Página não encontrada — Gumô Flow",
};

export default function NotFound() {
  return (
    <FlowStatusScreen
      eyebrow="Erro 404"
      title="Página não encontrada"
      description="O endereço acessado não existe ou foi movido. Confira o link ou volte para o painel do Gumô Flow."
      primaryAction={{ href: "/pedidos", label: "Ir para os pedidos" }}
      secondaryAction={{ href: "/login", label: "← Voltar para o login" }}
    />
  );
}
