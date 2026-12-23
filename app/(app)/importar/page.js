import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { IMPORT_FIELDS } from "@/lib/csv";
import ImportForm from "./import-form";

export const metadata = { title: "Importar planilha — Gumô Flow" };

export default async function ImportPage({ searchParams }) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const access = await getCompanyAccess(user, company.id);

  const params = await searchParams;
  const tipo = params?.tipo === "produtos" ? "produtos" : "clientes";
  if (tipo === "produtos" && !can(access, "catalogo")) redirect("/catalogo");

  const fields = IMPORT_FIELDS[tipo];

  return (
    <>
      <Link href={tipo === "produtos" ? "/catalogo" : "/clientes"} className="back">
        ← {tipo === "produtos" ? "Catálogo" : "Clientes"}
      </Link>

      <div className="page-head">
        <div>
          <h1>Importar planilha</h1>
          <p className="muted">
            Entra com {tipo === "produtos" ? "produtos no catálogo" : "clientes no cadastro"} de{" "}
            {company.name || "sua empresa"} de uma vez. O que já existe é pulado.
          </p>
        </div>
      </div>

      <div className="chips">
        <Link href="/importar?tipo=clientes" className={tipo === "clientes" ? "chip active" : "chip"}>
          Clientes
        </Link>
        {can(access, "catalogo") && (
          <Link href="/importar?tipo=produtos" className={tipo === "produtos" ? "chip active" : "chip"}>
            Catálogo
          </Link>
        )}
      </div>

      <section className="card">
        <h2>Como funciona</h2>
        <ol className="steps muted small">
          <li>Baixe o modelo e abra no Excel ou no Google Planilhas.</li>
          <li>Preencha uma linha por {tipo === "produtos" ? "produto" : "cliente"}.</li>
          <li>Salve em CSV e escolha o arquivo aqui, ou cole as linhas.</li>
        </ol>

        <p className="muted small">
          Colunas, nesta ordem: {fields.join(" · ")}.
        </p>

        <a href={`/importar/modelo?tipo=${tipo}`} className="btn" download>
          Baixar modelo (.csv)
        </a>
      </section>

      <section className="card">
        <h2>Escolher os dados</h2>
        <ImportForm tipo={tipo} />
      </section>
    </>
  );
}
