"use client";

import { useSyncExternalStore } from "react";
import {
  isIosDevice,
  isStandalone,
  readInstallDismissed,
  resolveInstallMode,
  saveInstallDismissed,
} from "@/lib/pwa-install";

let promptEvent = null;
let installed = false;
let dismissed = false;
const listeners = new Set();

function emit() {
  listeners.forEach((listener) => listener());
}

// O evento dispara uma vez por carregamento e pode chegar antes da hidratação.
// Por isso a escuta fica no módulo, não em um useEffect.
if (typeof window !== "undefined") {
  dismissed = readInstallDismissed(window);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    promptEvent = event;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    promptEvent = null;
    installed = true;
    emit();
  });
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getMode = () =>
  resolveInstallMode({
    standalone: installed || isStandalone(window),
    hasPrompt: Boolean(promptEvent),
    ios: isIosDevice(navigator),
  });

export function useInstallMode() {
  return useSyncExternalStore(subscribe, getMode, () => "none");
}

export function useInstallDismissed() {
  return useSyncExternalStore(subscribe, () => dismissed, () => true);
}

export function dismissInstall() {
  dismissed = true;
  saveInstallDismissed(window);
  emit();
}

export async function promptInstall() {
  const event = promptEvent;
  if (!event) return;
  promptEvent = null; // cada evento só pode abrir o diálogo uma vez
  try {
    await event.prompt();
    const choice = await event.userChoice;
    if (choice?.outcome === "dismissed") dismissInstall();
  } catch {
    // O navegador recusou o diálogo: some o botão até o próximo evento.
  }
  emit();
}
