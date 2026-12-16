import Link from "next/link";
import { logout } from "@/app/login/actions";
import { requireUser } from "@/lib/auth";
import { getActiveCompany, listCompanies } from "@/lib/company";
import { get } from "@/lib/db";
import { getCompanyRole } from "@/lib/roles";
import { resolveCompanyTheme } from "@/lib/themes";
import { BrandLogo } from "./brand-logo";
import { setActiveCompany } from "./conta/actions";
import {
  MobileDrawerBackdrop,
  MobileDrawerClose,
  MobileMenuButton,
} from "./mobile-drawer";
import { NavLinks } from "./nav";
import { SidebarNav } from "./sidebar-nav";
import { GumoIADrawer } from "@/components/gumo-ia-drawer";
import "./app-upgrade.css";

function initials(name) {
  return String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export default async function AppLayout({ children }) {
  const user = await requireUser();
  const [companies, company] = await Promise.all([
    listCompanies(user.id),
    getActiveCompany(user.id),
  ]);
  const { mode: themeMode, accent: themeAccent } = resolveCompanyTheme(company);
  const logoUrl = company?.hasLogo
    ? `/empresa/logo?v=${encodeURIComponent(company.version)}`
    : null;

  let canReport = false;
  let pendingQuotes = 0;
  let lowStock = 0;

  if (company?.id) {
    const [role, qRow, sRow] = await Promise.all([
      getCompanyRole(user, company.id),
      get(
        "SELECT COUNT(*) AS total FROM orders WHERE company_id = ? AND status = 'orcamento'",
        [company.id],
      ),
      get(
        "SELECT COUNT(*) AS total FROM products WHERE company_id = ? AND active = 1 AND stock <= min_stock",
        [company.id],
      ),
    ]);
    canReport = role === "dono";
    pendingQuotes = Number(qRow?.total ?? 0);
    lowStock = Number(sRow?.total ?? 0);
  }

  const needsCompanySetup =
    company && (!company.name || company.name.trim().toLowerCase() === "minha empresa");

  return (
    <div
      id="gf-app-root"
      className="app gf-app-v2"
      data-theme={themeMode}
      data-accent={themeAccent}
    >
      <MobileDrawerBackdrop />

      <aside id="gf-sidebar" className="sidebar gf-sidebar-v2" aria-label="Navegação lateral">
        <div className="gf-side-top">
          <div className="gf-side-brand-row">
            <Link href="/pedidos" className="brand gf-brand-mark">
              <BrandLogo className="brand-img" width={146} height={32} maskId="gumoCutSide" />
            </Link>
            <MobileDrawerClose />
          </div>

          {company && (
            <details className="company-switch gf-company-top">
              <summary className="company-card" title="Gerenciar ou trocar empresa">
                {logoUrl ? (
                  <img src={logoUrl} alt="" className="company-logo" width={30} height={30} />
                ) : (
                  <span className="company-initial" aria-hidden="true">
                    {(company.name || "?").trim().charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="company-meta">
                  <small>{companies.length > 1 ? "Empresa · trocar" : "Empresa ativa"}</small>
                  <strong>{company.name || "Sem nome"}</strong>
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
              </summary>

              <div className="company-menu">
                {companies.map((item) => (
                  <form action={setActiveCompany} key={item.id}>
                    <input type="hidden" name="id" value={item.id} />
                    <button
                      type="submit"
                      className={item.id === company.id ? "company-pick in-use" : "company-pick"}
                    >
                      <span>{item.name || "Sem nome"}</span>
                      {item.id === company.id && <span aria-hidden="true">✓</span>}
                    </button>
                  </form>
                ))}
                <Link href="/conta#empresas" className="company-manage">
                  Gerenciar empresas
                </Link>
              </div>
            </details>
          )}

          <Link href="/pedidos/novo" className="gf-side-cta">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span>Novo orçamento</span>
          </Link>
        </div>

        <SidebarNav
          isOwner={Boolean(user.isOwner)}
          canReport={canReport}
          pendingQuotes={pendingQuotes}
          lowStock={lowStock}
        />

        <div className="sidebar-foot gf-side-foot">
          {pendingQuotes > 0 ? (
            <Link href="/pedidos?status=orcamento" className="gf-side-callout">
              <span className="gf-callout-dot" aria-hidden="true" />
              <div>
                <strong>
                  {pendingQuotes === 1
                    ? "1 orçamento pendente"
                    : `${pendingQuotes} orçamentos pendentes`}
                </strong>
                <small>Clique para acompanhar →</small>
              </div>
            </Link>
          ) : needsCompanySetup ? (
            <Link href="/conta" className="gf-side-callout">
              <span className="gf-callout-dot" aria-hidden="true" />
              <div>
                <strong>Personalize sua empresa</strong>
                <small>Adicione nome e logo nos PDFs →</small>
              </div>
            </Link>
          ) : null}

          <div className="gf-user-row">
            <Link href="/conta" className="user-card gf-user-compact" title="Conta e senha">
              <span className="avatar" aria-hidden="true">
                {initials(user.name)}
              </span>
              <span className="user-meta">
                <strong>{user.name}</strong>
                <small>Conta e senha</small>
              </span>
            </Link>

            <form action={logout}>
              <button
                type="submit"
                className="gf-logout-icon"
                title="Sair da conta"
                aria-label="Sair da conta"
              >
                <svg
                  width="17"
                  height="17"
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
              </button>
            </form>
          </div>
        </div>
      </aside>

      <div className="content">
        <header className="topbar gf-global-topbar">
          <div className="topbar-inner">
            <div className="gf-topbar-left gf-mobile-only">
              <MobileMenuButton />
              <Link href="/pedidos" className="brand gf-brand-mark">
                <BrandLogo className="brand-img" width={134} height={30} maskId="gumoCutTop" />
              </Link>
            </div>

            <div className="gf-desktop-topbar-context">
              <span className="gf-desktop-topbar-dot" aria-hidden="true" />
              <span className="gf-desktop-topbar-company">
                {company?.name || "Minha empresa"}
              </span>
            </div>

            <div className="topbar-user">
              <GumoIADrawer companyName={company?.name || "Minha empresa"} />
              <div className="gf-topbar-mobile-user">
                {logoUrl && (
                  <Link href="/conta" className="company-mark" title={company?.name || "Empresa"}>
                    <img src={logoUrl} alt="" className="company-logo" width={26} height={26} />
                  </Link>
                )}
                <Link href="/conta" className="avatar" title={`${user.name} — Conta`}>
                  {initials(user.name)}
                </Link>
                <form action={logout}>
                  <button type="submit" className="btn btn-ghost btn-sm">
                    Sair
                  </button>
                </form>
              </div>
            </div>
          </div>
        </header>

        <main className="shell">{children}</main>
      </div>

      <NavLinks className="tabbar" isOwner={user.isOwner} canReport={canReport} />
    </div>
  );
}
