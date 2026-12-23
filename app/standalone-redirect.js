"use client";

import { useEffect } from "react";
import Link from "next/link";
import { isStandalone } from "@/lib/pwa-install";

// O app instalado abre em "/" (start_url). Lá a página de venda fica escondida por CSS
// desde o primeiro quadro (landing.css) e o painel abre em seguida; sem sessão, /login.
export function StandaloneRedirect() {
  useEffect(() => {
    if (isStandalone(window)) window.location.replace("/pedidos");
  }, []);

  return (
    <p className="gf-land-opening">
      Abrindo o painel… <Link href="/pedidos">Abrir agora</Link>
    </p>
  );
}
