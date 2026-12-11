import Link from "next/link";
import { logout } from "@/app/login/actions";
import { requireUser } from "@/lib/auth";
import { getActiveCompany, listCompanies } from "@/lib/company";
import { getCompanyRole } from "@/lib/roles";
import { setActiveCompany } from "./conta/actions";
import { NavLinks } from "./nav";

function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export default async function AppLayout({ children }) {
  const user = await requireUser();
  const companies = await listCompanies(user.id);
  const company = await getActiveCompany(user.id);
  const canReport = company ? (await getCompanyRole(user, company.id)) === "dono" : false;
  const logoUrl = company?.hasLogo
    ? `/empresa/logo?v=${encodeURIComponent(company.version)}`
    : null;

  return (
    <div className="app">
      <aside className="sidebar">
        <Link href="/pedidos" className="brand">
          <img src="/brand/gumo-simbolo-flow.svg" alt="" className="logo" width={38} height={38} />
          <span className="brand-text">
            <strong className="brand-name">Gumô</strong>
            <span className="brand-product">Flow</span>
          </span>
        </Link>

        <NavLinks className="sidenav" isOwner={user.isOwner} canReport={canReport} />

        <div className="sidebar-foot">
          {company && (
            <details className="company-switch">
              <summary className="company-card" title="Trocar empresa">
                {logoUrl ? (
                  <img src={logoUrl} alt="" className="company-logo" width={30} height={30} />
                ) : (
                  <span className="company-initial" aria-hidden="true">
                    {(company.name || "?").trim().charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="company-meta">
                  <small>{companies.length > 1 ? "Sua empresa · trocar" : "Sua empresa"}</small>
                  <strong>{company.name || "Sem nome"}</strong>
                </span>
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
          <Link href="/conta" className="user-card" title="Conta e senha">
            <span className="avatar" aria-hidden="true">
              {initials(user.name)}
            </span>
            <span className="user-meta">
              <strong>{user.name}</strong>
              <small>Conta e senha</small>
            </span>
          </Link>
          <form action={logout}>
            <button type="submit" className="btn btn-ghost btn-sm btn-block">
              Sair
            </button>
          </form>
        </div>
      </aside>

      <div className="content">
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/pedidos" className="brand">
              <img src="/brand/gumo-simbolo-flow.svg" alt="" className="logo" width={38} height={38} />
              <span className="brand-text">
                <strong className="brand-name">Gumô</strong>
                <span className="brand-product">Flow</span>
              </span>
            </Link>

            <div className="topbar-user">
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
        </header>

        <main className="shell">{children}</main>
      </div>

      <NavLinks className="tabbar" isOwner={user.isOwner} canReport={canReport} />
    </div>
  );
}
