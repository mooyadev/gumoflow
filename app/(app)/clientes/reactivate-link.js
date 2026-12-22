"use client";

import { useRouter } from "next/navigation";

// Abre o WhatsApp com a mensagem pronta e registra o contato. O link abre no próprio
// clique (sem bloqueio de pop-up); `keepalive` conclui o registro mesmo quando o
// celular troca para o aplicativo do WhatsApp.
export default function ReactivateLink({ clientId, href }) {
  const router = useRouter();

  function registerContact() {
    fetch(`/api/clientes/${clientId}/contato`, { method: "POST", keepalive: true })
      .then((response) => {
        if (response.ok) router.refresh();
      })
      .catch(() => {
        // Sem rede: a conversa abre do mesmo jeito, só o selo não aparece.
      });
  }

  return (
    <a href={href} target="_blank" rel="noreferrer" className="btn btn-sm gf-reactivate-btn" onClick={registerContact}>
      Reativar no WhatsApp
    </a>
  );
}
