import { redirect } from "next/navigation";
import { companyLabel } from "@/lib/account-sections";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { getCompanyRole } from "@/lib/roles";
import { listTeam } from "@/lib/team";
import ConfirmButton from "../usuarios/confirm-button";
import { EmailInvitePanel } from "../usuarios/email-invite-controls";
import { removeMember } from "./actions";

export const metadata = { title: "Equipe — Gumô Flow" };

const ERRORS = {
  dono: "O dono da empresa não pode ser removido.",
  not_found: "Esta pessoa já não faz parte da equipe.",
};

export default async function TeamPage({ searchParams }) {
  const user = await requireUser();
  const [company, params] = await Promise.all([requireCompany(user.id), searchParams]);
  const role = await getCompanyRole(user, company.id);
  if (role !== "dono") redirect("/pedidos");

  const team = await listTeam(await getDB(), company.id);
  const error = Object.hasOwn(ERRORS, String(params?.erro)) ? ERRORS[params.erro] : null;

  return (
    <>
      <div className="page-head gf-page-head-compact">
        <div>
          <h1>Equipe</h1>
          <p className="muted">
            {team.length === 1 ? "1 pessoa" : `${team.length} pessoas`} com acesso a {companyLabel(company.name)}
          </p>
        </div>
      </div>

      {error && <p className="alert">{error}</p>}
      {params?.ok === "removido" && <p className="ok">Acesso removido.</p>}

      <section className="card">
        <h2>Convidar vendedor</h2>
        <p className="muted small">
          A pessoa recebe por e-mail um link válido por 48 horas para criar a própria senha. O vendedor
          faz orçamentos e pedidos, mas não vê custos nem abre Relatórios e Financeiro.
        </p>
        <EmailInvitePanel key={company.id} fixedCompanyId={company.id} defaultOpen />
      </section>

      <section className="card">
        <h2>Pessoas</h2>
        {team.map((person) => (
          <div key={person.id} className="user-row">
            <strong>{person.name}</strong>
            <span className="muted small gf-team-email">{person.email}</span>
            <span className="row-actions">
              {person.pending && <span className="badge badge-warn">Convite pendente</span>}
              {person.id === user.id && <span className="badge badge-plain">Você</span>}
              <span className={`badge ${person.role === "dono" ? "badge-quote" : "badge-plain"}`}>
                {person.role === "dono" ? "Dono" : "Vendedor"}
              </span>
              {person.role !== "dono" && (
                <ConfirmButton
                  action={removeMember}
                  message={`Remover o acesso de ${person.name} a esta empresa? Os pedidos feitos por essa pessoa continuam salvos. Para ela voltar depois, será preciso falar com o suporte.`}
                  fields={{ companyId: company.id, userId: person.id }}
                  label="Remover"
                  pendingLabel="Removendo…"
                  className="btn btn-sm btn-danger-ghost"
                />
              )}
            </span>
          </div>
        ))}
      </section>
    </>
  );
}
