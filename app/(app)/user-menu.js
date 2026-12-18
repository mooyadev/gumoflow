"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/login/actions";

// Menu do avatar na topbar mobile: conta e "Sair" ficam aqui dentro,
// mantendo a barra superior limpa (padrão Gumô Bid).
export function UserMenu({ initials, name }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const pathname = usePathname();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    }
    function onKey(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="gf-user-menu" ref={rootRef}>
      <button
        type="button"
        className="avatar gf-user-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Menu da conta de ${name}`}
        onClick={() => setOpen((value) => !value)}
      >
        {initials}
      </button>

      {open && (
        <div className="gf-user-menu-panel" role="menu">
          <div className="gf-user-menu-head">
            <strong>{name}</strong>
            <small>Sessão ativa</small>
          </div>
          <Link href="/conta" className="gf-user-menu-item" role="menuitem">
            Conta e senha
          </Link>
          <form action={logout}>
            <button type="submit" className="gf-user-menu-item is-danger" role="menuitem">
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
              Sair da conta
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
