import { notFound } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { get } from "@/lib/db";
import { canUseModule } from "@/lib/roles";
import { saveConfigCatalogoOnline } from "./actions";
import { CatalogoOnlineForm } from "./catalogo-online-form";

export const metadata = { title: "Catálogo Online — Gumô Flow" };

export default async function CatalogoOnlinePage() {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const isManager = await canUseModule(user.id, company.id, "catalogo");
  if (!isManager) notFound();

  const row = await get(
    `SELECT catalogo_ativo, catalogo_slug, catalogo_exibir_preco, catalogo_ocultar_sem_estoque
       FROM companies WHERE id = ?`,
    [company.id],
  );

  const ativo = Number(row?.catalogo_ativo) === 1;
  const slug = row?.catalogo_slug || "";
  const exibirPreco = row?.catalogo_exibir_preco === undefined || row?.catalogo_exibir_preco === null
    ? 1
    : Number(row.catalogo_exibir_preco);
  const ocultarSemEstoque = Number(row?.catalogo_ocultar_sem_estoque) === 1;

  return (
    <>
      <Link href="/catalogo" className="back">
        ← Catálogo
      </Link>

      <div className="page-head">
        <div>
          <h1>Catálogo Online</h1>
          <p className="muted">
            Publique sua loja virtual. Clientes fazem o pedido direto pelo link e você recebe um
            rascunho de orçamento no Flow.
          </p>
        </div>
      </div>

      <CatalogoOnlineForm
        saveAction={saveConfigCatalogoOnline}
        initialAtivo={ativo}
        initialSlug={slug}
        initialExibirPreco={exibirPreco}
        initialOcultarSemEstoque={ocultarSemEstoque}
        companyName={company.name}
      />
    </>
  );
}
