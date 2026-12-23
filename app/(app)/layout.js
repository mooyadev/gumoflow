import Link from "next/link";
import { cookies } from "next/headers";
import { companyLabel } from "@/lib/account-sections";
import { getUser, requireUser } from "@/lib/auth";
import { getActiveCompany, listCompanies } from "@/lib/company";
import { computeOnboardingSteps } from "@/lib/onboarding";
import { getOnboardingCounts } from "@/lib/onboarding-data";
import { get } from "@/lib/db";
import { canSeeRevenue, visibleModules } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { todayInSaoPaulo } from "@/lib/order-commercial";
import {
  normalizeUserThemePref,
  resolveCompanyTheme,
  resolveEffectiveThemeMode,
  resolveThemeColor,
  THEME_SCHEME_COOKIE,
} from "@/lib/themes";
import { BrandLogo } from "./brand-logo";
import { FlowOnboarding } from "./flow-onboarding";
import { setActiveCompany } from "./conta/actions";
import {
  MobileDrawerBackdrop,
  MobileDrawerClose,
  MobileMenuButton,
} from "./mobile-drawer";
import { NavLinks } from "./nav";
import { SidebarNav } from "./sidebar-nav";
import { UserMenu } from "./user-menu";
import { GumoIADrawer } from "@/components/gumo-ia-drawer";
import { InstallBanner } from "./install-app";
import { ThemeSync } from "./theme-sync";
import "./app-upgrade.css";
import { CheckIcon } from "@/components/icons";

function initials(name) {
  return String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

// Modo efetivo: preferência pessoal do login > tema da empresa ativa.
async function resolveLayoutTheme(user, company) {
  const { mode: companyMode, accent } = resolveCompanyTheme(company);
  const userPref = normalizeUserThemePref(user?.themePref);
  const schemeHint = userPref === "system" ? (await cookies()).get(THEME_SCHEME_COOKIE)?.value : "";
  const mode = resolveEffectiveThemeMode({ userPref, companyMode, schemeHint });
  return { mode, accent, userPref };
}

// Cor da barra do navegador/PWA acompanha o tema efetivo (claro, escuro ou automático).
export async function generateViewport() {
  const user = await getUser();
  if (!user) return {};
  const company = await getActiveCompany(user.id);
  const { mode, userPref } = await resolveLayoutTheme(user, company);
  return { themeColor: resolveThemeColor({ userPref, effectiveMode: mode }) };
}

export default async function AppLayout({ children }) {
  const user = await requireUser();
  const [companies, company] = await Promise.all([
    listCompanies(user.id),
    getActiveCompany(user.id),
  ]);
  const { mode: themeMode, accent: themeAccent, userPref } = await resolveLayoutTheme(user, company);
  const logoUrl = company?.hasLogo
    ? `/empresa/logo?v=${encodeURIComponent(company.version)}`
    : null;

  let access = null;
  let modules = visibleModules(null);
  let pendingQuotes = 0;
  let lowStock = 0;
  let dueReceivables = 0;
  let onboardingSteps = computeOnboardingSteps();

  if (company?.id) {
    const [companyAccess, qRow, sRow, counts, dRow] = await Promise.all([
      getCompanyAccess(user, company.id),
      get(
        "SELECT COUNT(*) AS total FROM orders WHERE company_id = ? AND status = 'orcamento'",
        [company.id],
      ),
      get(
        "SELECT COUNT(*) AS total FROM products WHERE company_id = ? AND active = 1 AND stock <= min_stock",
        [company.id],
      ),
      getOnboardingCounts(company.id),
      // Parcelas em aberto vencendo hoje ou atrasadas (selo do Financeiro).
      get(
        `SELECT COUNT(*) AS total
           FROM pedido_parcelas p
           JOIN orders o ON o.id = p.pedido_id AND o.company_id = p.company_id
          WHERE p.company_id = ? AND p.status <> 'pago' AND p.vencimento <= ? AND o.status <> 'cancelado'`,
        [company.id, todayInSaoPaulo()],
      ),
    ]);
    onboardingSteps = computeOnboardingSteps({ companyName: company.name, ...counts });
    access = companyAccess;
    modules = visibleModules(access);
    pendingQuotes = Number(qRow?.total ?? 0);
    lowStock = Number(sRow?.total ?? 0);
    dueReceivables = modules.financeiro ? Number(dRow?.total ?? 0) : 0;
  }

  const needsCompanySetup =
    company && (!company.name || company.name.trim().toLowerCase() === "minha empresa");

  return (
    <div
      id="gf-app-root"
      className="app gf-app-v2"
      data-theme={themeMode}
      data-accent={themeAccent}
      data-theme-pref={userPref || "empresa"}
    >
      <ThemeSync pref={userPref} />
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
                    {companyLabel(company.name).charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="company-meta">
                  <small>{companies.length > 1 ? "Empresa · trocar" : "Empresa ativa"}</small>
                  <strong>{companyLabel(company.name)}</strong>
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
                      <span>{companyLabel(item.name)}</span>
                      {item.id === company.id && <CheckIcon />}
                    </button>
                  </form>
                ))}
                {modules.configuracoes && (
                  <Link href="/conta?secao=empresa#empresas" className="company-manage">
                    Gerenciar empresas
                  </Link>
                )}
              </div>
            </details>
          )}

          <Link href="/pedidos/novo" className="gf-side-cta" data-tour="novo-pedido">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span>Novo orçamento</span>
          </Link>
        </div>

        <SidebarNav
          isOwner={Boolean(user.isOwner)}
          modules={modules}
          pendingQuotes={pendingQuotes}
          lowStock={lowStock}
          dueReceivables={dueReceivables}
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
          ) : needsCompanySetup && modules.configuracoes ? (
            <Link href="/conta?secao=empresa" className="gf-side-callout">
              <span className="gf-callout-dot" aria-hidden="true" />
              <div>
                <strong>Personalize sua empresa</strong>
                <small>Adicione nome e logo nos PDFs →</small>
              </div>
            </Link>
          ) : null}

          <div className="gf-user-row">
            <UserMenu
              variant="sidebar"
              initials={initials(user.name)}
              name={user.name}
              email={user.email}
              showUsers={Boolean(user.isOwner)}
            />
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
              <GumoIADrawer companyName={company?.name || "Minha empresa"} showRevenue={canSeeRevenue(access)} />
              <div className="gf-topbar-mobile-user">
                <UserMenu
                  initials={initials(user.name)}
                  name={user.name}
                  email={user.email}
                  showUsers={Boolean(user.isOwner)}
                />
              </div>
            </div>
          </div>
        </header>

        <main className="shell">
          <InstallBanner />
          {children}
        </main>
      </div>

      <NavLinks className="tabbar" isOwner={user.isOwner} modules={modules} />

      {company?.id && (
        <FlowOnboarding userId={user.id} companyId={company.id} steps={onboardingSteps} />
      )}
    </div>
  );
}
