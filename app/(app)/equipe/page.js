import { redirect } from "next/navigation";
import { companyLabel } from "@/lib/account-sections";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { can, canGrant, PERMISSION_MODULES, profileLabel } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { listTeam } from "@/lib/team";
import { EmailInvitePanel } from "../usuarios/email-invite-controls";
import { MemberControls } from "./member-controls";

export const metadata = { title: "Equipe — Gumô Flow" };

function moduleNames(person) {
  return PERMISSION_MODULES.filter((item) => can(person, item.id)).map((item) => item.label).join(" · ");
}

export default async function TeamPage() {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const access = await getCompanyAccess(user, company.id);
  if (!can(access, "equipe")) redirect("/pedidos");

  const team = await listTeam(await getDB(), company.id);
  const activeCount = team.filter((person) => person.active).length;
  const isOwner = access.role === "dono";
  const limitTo = isOwner ? null : access;
  // Mesmas regras de updateTeamMember, só para não mostrar botão que daria 403.
  const canEdit = (person) => {
    if (person.titular) return person.id === user.id;
    return isOwner || (person.id !== user.id && canGrant(access, person));
  };

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Equipe</h1>
          <p className="muted">
            {activeCount === 1 ? "1 pessoa" : `${activeCount} pessoas`} com acesso a {companyLabel(company.name)}
          </p>
        </div>
      </div>

      <section className="card">
        <h2>Pessoas</h2>
        {team.map((person) => (
          <div key={person.id} className={`gf-member${person.active ? "" : " is-off"}`}>
            <div className="gf-member-id">
              <strong>{person.name}</strong>
              <span className="muted small gf-team-email">{person.email}</span>
              {person.role === "personalizado" && <span className="muted small">{moduleNames(person)}</span>}
            </div>
            <div className="row-actions gf-member-badges">
              {person.id === user.id && <span className="badge badge-plain">Você</span>}
              {!person.active && <span className="badge badge-off">Desativado</span>}
              {person.active && person.pending && <span className="badge badge-warn">Convite pendente</span>}
              <span className={`badge ${person.role === "dono" ? "badge-quote" : "badge-plain"}`}>
                {person.titular ? "Dono titular" : profileLabel(person.role)}
              </span>
            </div>
            {canEdit(person) && (
              <MemberControls
                companyId={company.id}
                person={{ id: person.id, name: person.name, role: person.role, permissions: person.permissions, active: person.active }}
                isSelf={person.id === user.id}
                limitTo={limitTo}
              />
            )}
          </div>
        ))}
      </section>

      <section className="card">
        <h2>Convidar pessoa</h2>
        <p className="muted small">
          A pessoa recebe por e-mail um link válido por 48 horas para criar a própria senha. Escolha um
          perfil e ajuste os módulos, se precisar. Dá para mudar depois.
        </p>
        <EmailInvitePanel key={company.id} fixedCompanyId={company.id} limitTo={limitTo} defaultOpen />
      </section>
    </>
  );
}
