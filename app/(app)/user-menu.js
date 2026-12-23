"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/login/actions";
import { ACCOUNT_PROFILE_HREF } from "@/lib/account-sections";
import { useInstallMode } from "@/app/pwa-install-store";
import { InstallIcon } from "@/components/icons";
import { reopenOnboarding } from "./flow-onboarding";

function LogoutIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

// Menu rápido de conta (pessoal). Usado no avatar da topbar mobile e no card
// do usuário no rodapé da sidebar desktop. Não duplica "Configurações" da
// empresa: aqui ficam só a conta pessoal, Usuários (dono) e Sair.
export function UserMenu({ initials, name, email = "", showUsers = false, variant = "topbar" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelId = useId();
  const pathname = usePathname();
  const canInstall = useInstallMode() !== "none";
  const isSidebar = variant === "sidebar";

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    }
    function onKey(event) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div className={`gf-user-menu${isSidebar ? " gf-user-menu--sidebar" : ""}`} ref={rootRef}>
      {isSidebar ? (
        <button
          ref={triggerRef}
          type="button"
          className={`user-card gf-user-compact gf-user-menu-card${open ? " is-open" : ""}`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={`Menu da conta de ${name}`}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="avatar" aria-hidden="true">
            {initials}
          </span>
          <span className="user-meta">
            <strong>{name}</strong>
            <small>Minha conta</small>
          </span>
          <svg
            className="gf-side-chev"
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="m7 15 5 5 5-5" />
            <path d="m7 9 5-5 5 5" />
          </svg>
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className="avatar gf-user-menu-trigger"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={`Menu da conta de ${name}`}
          onClick={() => setOpen((value) => !value)}
        >
          {initials}
        </button>
      )}

      {open && (
        <div id={panelId} className="gf-user-menu-panel" role="menu" aria-label="Minha conta">
          <div className="gf-user-menu-head">
            <span className="avatar gf-user-menu-avatar" aria-hidden="true">
              {initials}
            </span>
            <span className="gf-user-menu-id">
              <strong>{name}</strong>
              <small>{email || "Sessão ativa"}</small>
            </span>
          </div>
          <Link href={ACCOUNT_PROFILE_HREF} className="gf-user-menu-item" role="menuitem" onClick={close}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21a8 8 0 0 1 16 0" />
            </svg>
            Minha conta e senha
          </Link>
          <Link
            href={`${ACCOUNT_PROFILE_HREF}#aparencia`}
            className="gf-user-menu-item"
            role="menuitem"
            onClick={close}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" />
            </svg>
            Aparência (claro/escuro)
          </Link>
          {canInstall && (
            <Link
              href={`${ACCOUNT_PROFILE_HREF}#instalar`}
              className="gf-user-menu-item"
              role="menuitem"
              onClick={close}
            >
              <InstallIcon size={16} />
              Instalar app
            </Link>
          )}
          {showUsers && (
            <Link href="/usuarios" className="gf-user-menu-item" role="menuitem" onClick={close}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              Usuários
            </Link>
          )}
          <button
            type="button"
            className="gf-user-menu-item"
            role="menuitem"
            onClick={() => {
              close();
              reopenOnboarding();
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
            </svg>
            Rever guia inicial
          </button>
          <div className="gf-user-menu-sep" role="separator" />
          <form action={logout}>
            <button type="submit" className="gf-user-menu-item is-danger" role="menuitem">
              <LogoutIcon />
              Sair
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
