"use client"; // Limites de erro precisam ser Client Components.

import { useEffect } from "react";
import { FlowStatusScreen } from "@/components/flow-status-screen";

export default function AppError({ error, retry, reset }) {
  useEffect(() => {
    console.error("[gumo-flow] erro inesperado", error);
  }, [error]);

  const digest = error instanceof Error && error.digest ? String(error.digest) : "";
  const tryAgain = typeof retry === "function" ? retry : reset;

  return (
    <FlowStatusScreen
      eyebrow="Algo deu errado"
      title="Não foi possível carregar esta tela"
      description="Tivemos um problema inesperado. Seus dados estão seguros. Tente novamente em instantes; se o erro continuar, fale com o suporte."
      primaryAction={
        typeof tryAgain === "function"
          ? { onClick: () => tryAgain(), label: "Tentar novamente" }
          : { href: "/pedidos", label: "Ir para os pedidos" }
      }
      secondaryAction={{ href: "/pedidos", label: "← Voltar para o painel" }}
      detail={digest ? `Código do erro para o suporte: ${digest}` : null}
    />
  );
}
