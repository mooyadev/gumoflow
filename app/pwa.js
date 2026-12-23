"use client";

import { useEffect } from "react";
import { isClientPage } from "@/lib/pwa-install";
import "./pwa-install-store"; // escuta beforeinstallprompt desde o carregamento

// Registra o service worker do painel (instalação e tela "Sem conexão").
export default function Pwa() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    if (isClientPage(window.location.pathname)) return;
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
  }, []);

  return null;
}
