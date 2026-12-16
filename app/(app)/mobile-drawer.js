"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

const DRAWER_EVENT = "gf-drawer-change";

function setDrawerState(open) {
  const root = document.getElementById("gf-app-root");
  if (!root) return;
  if (open) {
    root.setAttribute("data-drawer", "open");
    document.body.style.overflow = "hidden";
  } else {
    root.removeAttribute("data-drawer");
    document.body.style.overflow = "";
  }
  window.dispatchEvent(new CustomEvent(DRAWER_EVENT, { detail: { open } }));
}

export function MobileMenuButton() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Fecha o drawer automaticamente ao mudar de rota.
  useEffect(() => {
    setDrawerState(false);
    setOpen(false);
  }, [pathname]);

  // Sincroniza estado, Escape, clique em links da sidebar e resize para desktop.
  useEffect(() => {
    function onDrawerChange(event) {
      setOpen(Boolean(event?.detail?.open));
    }

    function onKeyDown(event) {
      if (event.key === "Escape") {
        setDrawerState(false);
      }
    }

    function onResize() {
      if (window.innerWidth > 960) {
        setDrawerState(false);
      }
    }

    function onSidebarClick(event) {
      const target = event.target;
      if (target instanceof Element && target.closest("a[href]")) {
        setDrawerState(false);
      }
    }

    const sidebar = document.getElementById("gf-sidebar");
    window.addEventListener(DRAWER_EVENT, onDrawerChange);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    sidebar?.addEventListener("click", onSidebarClick);

    return () => {
      window.removeEventListener(DRAWER_EVENT, onDrawerChange);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      sidebar?.removeEventListener("click", onSidebarClick);
      document.body.style.overflow = "";
    };
  }, []);

  return (
    <button
      type="button"
      className="gf-menu-btn"
      aria-label={open ? "Fechar menu" : "Abrir menu"}
      aria-controls="gf-sidebar"
      aria-expanded={open}
      onClick={() => setDrawerState(!open)}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <line x1="3" y1="6" x2="21" y2="6" />
        <line x1="3" y1="12" x2="21" y2="12" />
        <line x1="3" y1="18" x2="21" y2="18" />
      </svg>
    </button>
  );
}

export function MobileDrawerClose() {
  return (
    <button
      type="button"
      className="gf-drawer-close"
      aria-label="Fechar menu"
      onClick={() => setDrawerState(false)}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </button>
  );
}

export function MobileDrawerBackdrop() {
  return (
    <div
      className="gf-drawer-backdrop"
      aria-hidden="true"
      onClick={() => setDrawerState(false)}
    />
  );
}
