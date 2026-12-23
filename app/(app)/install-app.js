"use client";

import {
  dismissInstall,
  promptInstall,
  useInstallDismissed,
  useInstallMode,
} from "@/app/pwa-install-store";
import { CloseIcon, InstallIcon, ShareIcon } from "@/components/icons";

// Convite discreto no topo do painel. Só no celular (CSS) e só quando o navegador
// oferece a instalação. Dispensado, não volta: o caminho fica em Minha conta.
export function InstallBanner() {
  const mode = useInstallMode();
  const dismissed = useInstallDismissed();
  if (mode !== "prompt" || dismissed) return null;

  return (
    <aside className="gf-install-banner" aria-label="Instalar o Gumô Flow">
      <span>Abra o Gumô Flow direto da tela inicial.</span>
      <button type="button" className="btn btn-sm" onClick={promptInstall}>
        <InstallIcon />
        Instalar app
      </button>
      <button
        type="button"
        className="gf-install-close"
        aria-label="Dispensar convite de instalação"
        onClick={dismissInstall}
      >
        <CloseIcon size={16} />
      </button>
    </aside>
  );
}

// Card fixo em Minha conta: continua disponível para quem dispensou o convite.
export function InstallCard() {
  const mode = useInstallMode();
  if (mode === "none") return null;

  return (
    <section className="card" id="instalar">
      <h2>Instalar no aparelho</h2>
      {mode === "prompt" ? (
        <>
          <p className="muted small">
            O Gumô Flow abre em tela cheia, com ícone próprio, sem a barra do navegador.
          </p>
          <button type="button" className="btn btn-primary" onClick={promptInstall}>
            <InstallIcon size={16} />
            Instalar app
          </button>
        </>
      ) : (
        <p className="muted small">
          No Safari, toque em <ShareIcon size={16} /> <strong>Compartilhar</strong> &gt;{" "}
          <strong>Adicionar à Tela de Início</strong>.
        </p>
      )}
    </section>
  );
}
