"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ACCOUNT_COMPANY_HREF } from "@/lib/account-sections";

function isActive(pathname, href) {
  if (!pathname) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav({
  isOwner = false,
  modules = {},
  pendingQuotes = 0,
  lowStock = 0,
  dueReceivables = 0,
}) {
  const pathname = usePathname();
  const hasManagement = isOwner || Object.values(modules).some(Boolean);
  const searchParams = useSearchParams();
  // "Configurações" = empresa. A seção pessoal (/conta?secao=perfil) pertence
  // ao menu de conta do rodapé, então não acende este item.
  const onProfileSection = pathname === "/conta" && searchParams?.get("secao") === "perfil";
  const [pendingPath, setPendingPath] = useState(null);

  useEffect(() => {
    setPendingPath(null);
  }, [pathname]);

  function handleNavClick(href, event) {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }
    if (pathname !== href) {
      setPendingPath(href);
    }
  }

  function itemClass(href) {
    const active = pendingPath ? pendingPath === href : isActive(pathname, href);
    const pending = pendingPath === href && !isActive(pathname, href);
    return `gf-nav-item${active ? " is-active" : ""}${pending ? " is-pending" : ""}`;
  }

  function isCurrent(href) {
    const active = pendingPath ? pendingPath === href : isActive(pathname, href);
    return active ? "page" : undefined;
  }

  return (
    <nav className="gf-sidenav" aria-label="Menu principal">
      <div className="gf-nav-group">
        <span className="gf-nav-label">Operação</span>

        <Link
          href="/pedidos"
          className={itemClass("/pedidos")}
          aria-current={isCurrent("/pedidos")}
          onClick={(event) => handleNavClick("/pedidos", event)}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
          <span>Pedidos</span>
          {pendingQuotes > 0 && (
            <span className="gf-nav-badge is-blue" title="Orçamentos aguardando aprovação">
              {pendingQuotes}
            </span>
          )}
        </Link>

        <Link
          href="/catalogo"
          className={itemClass("/catalogo")}
          data-tour="catalogo"
          aria-current={isCurrent("/catalogo")}
          onClick={(event) => handleNavClick("/catalogo", event)}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
            <line x1="12" y1="22.08" x2="12" y2="12" />
          </svg>
          <span>Catálogo</span>
          {lowStock > 0 && (
            <span className="gf-nav-badge is-warn" title="Produtos no estoque mínimo">
              {lowStock}
            </span>
          )}
        </Link>

        <Link
          href="/clientes"
          className={itemClass("/clientes")}
          data-tour="clientes"
          aria-current={isCurrent("/clientes")}
          onClick={(event) => handleNavClick("/clientes", event)}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          <span>Clientes</span>
        </Link>
      </div>

      {hasManagement && (
      <div className="gf-nav-group">
        <span className="gf-nav-label">Gestão</span>

        {modules.relatorios && (
          <Link
            href="/relatorios"
            className={itemClass("/relatorios")}
            aria-current={isCurrent("/relatorios")}
            onClick={(event) => handleNavClick("/relatorios", event)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="20" x2="18" y2="10" />
              <line x1="12" y1="20" x2="12" y2="4" />
              <line x1="6" y1="20" x2="6" y2="14" />
            </svg>
            <span>Relatórios</span>
          </Link>
        )}

        {modules.financeiro && (
          <Link
            href="/financeiro"
            className={itemClass("/financeiro")}
            aria-current={isCurrent("/financeiro")}
            onClick={(event) => handleNavClick("/financeiro", event)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <line x1="2" y1="10" x2="22" y2="10" />
              <line x1="6" y1="15" x2="10" y2="15" />
            </svg>
            <span>Financeiro</span>
            {dueReceivables > 0 && (
              <span className="gf-nav-badge is-warn" title="Parcelas vencendo hoje ou atrasadas">
                {dueReceivables}
              </span>
            )}
          </Link>
        )}

        {modules.equipe && (
          <Link
            href="/equipe"
            className={itemClass("/equipe")}
            aria-current={isCurrent("/equipe")}
            onClick={(event) => handleNavClick("/equipe", event)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M19 8v6M22 11h-6" />
            </svg>
            <span>Equipe</span>
          </Link>
        )}

        {isOwner && (
          <Link
            href="/usuarios"
            className={itemClass("/usuarios")}
            aria-current={isCurrent("/usuarios")}
            onClick={(event) => handleNavClick("/usuarios", event)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
            <span>Usuários</span>
          </Link>
        )}

        {modules.configuracoes && (
          <Link
            href={ACCOUNT_COMPANY_HREF}
            className={onProfileSection && !pendingPath ? "gf-nav-item" : itemClass("/conta")}
            aria-current={onProfileSection && !pendingPath ? undefined : isCurrent("/conta")}
            onClick={(event) => handleNavClick("/conta", event)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span>Configurações</span>
          </Link>
        )}
      </div>
      )}
    </nav>
  );
}
