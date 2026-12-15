import { requireUser } from "@/lib/auth";
import { getActiveCompany, listArchivedCompanies, listCompanies } from "@/lib/company";
import { get } from "@/lib/db";
import { getCompanyRole } from "@/lib/roles";
import {
  addCompany,
  archiveCompany,
  changePassword,
  restoreCompany,
  setActiveCompany,
} from "./actions";
import CompanyForm from "./company-form";
import PixForm from "./pix-form";
import RecoveryForm from "./recovery-form";
import ThemeForm from "./theme-form";

export const metadata = { title: "Conta — Gumô Flow" };

const ERRORS = {
  atual: "A senha atual não confere.",
  curta: "A nova senha precisa ter pelo menos 8 caracteres.",
  empresa: "Dê um nome à empresa.",
  dono: "Só o dono da empresa pode mudar isso.",
  ultima: "Você precisa de pelo menos uma empresa ativa. Crie outra antes de arquivar esta.",
  pix_chave: "Informe uma chave Pix para habilitar a cobrança via Pix.",
};

const OKS = {
  senha: "Senha alterada.",
  empresa: "Empresa salva.",
  arquivada: "Empresa arquivada. Os dados continuam guardados.",
  restaurada: "Empresa de volta à lista.",
  pix: "Configuração de Pix salva.",
  tema: "Tema da empresa salvo.",
};

export default async function AccountPage({ searchParams }) {
  const user = await requireUser();
  const companies = await listCompanies(user.id);
  const active = await getActiveCompany(user.id);
  const role = active ? await getCompanyRole(user, active.id) : null;
  const canManage = role === "dono";
  const archived = await listArchivedCompanies(user.id);
  const pixConfig =
    active && canManage
      ? await get(
          "SELECT pix_enabled, pix_key, pix_name, pix_city, pix_on_quote FROM companies WHERE id = ?",
          [active.id],
        )
      : null;
  const recovery = await get("SELECT recovery_created_at FROM users WHERE id = ?", [user.id]);
  const codeDate = recovery?.recovery_created_at
    ? recovery.recovery_created_at.slice(0, 10).split("-").reverse().join("/")
    : "";
  const params = await searchParams;
  const error = ERRORS[params?.erro];
  const ok = OKS[params?.ok];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Conta</h1>
          <p className="muted">
            {user.name} · {user.email}
            {active && ` · ${canManage ? "dono" : "vendedor"} em ${active.name || "sem nome"}`}
          </p>
        </div>
      </div>

      {ok && <p className="ok">{ok}</p>}
      {error && <p className="alert">{error}</p>}

      {!canManage && (
        <p className="muted small">
          Você entra nesta empresa como vendedor. Monta orçamento, muda etapa e cadastra cliente.
          Preço, catálogo, empresa e backup ficam com o dono.
        </p>
      )}

      {canManage && (
        <section className="card" id="empresas">
          <h2>Suas empresas</h2>
          <p className="muted small">
            Um login pode ter mais de uma empresa. Ao trocar, o catálogo, os clientes, o estoque e
            os pedidos mudam junto. A empresa em uso aparece no menu e nos arquivos exportados.
          </p>

          {companies.length > 0 ? (
            <ul className="company-list">
              {companies.map((company) => {
                const inUse = company.id === active?.id;
                return (
                  <li key={company.id} className={inUse ? "company-row in-use" : "company-row"}>
                    {company.hasLogo ? (
                      <img
                        src={`/empresa/logo?id=${company.id}&v=${encodeURIComponent(company.version)}`}
                        alt=""
                        className="company-logo"
                        width={30}
                        height={30}
                      />
                    ) : (
                      <span className="company-initial" aria-hidden="true">
                        {(company.name || "?").trim().charAt(0).toUpperCase()}
                      </span>
                    )}

                    <span className="company-row-name">{company.name || "Sem nome"}</span>

                    {inUse ? (
                      <span className="badge badge-plain">Em uso</span>
                    ) : (
                      <form action={setActiveCompany}>
                        <input type="hidden" name="id" value={company.id} />
                        <button type="submit" className="btn btn-sm">
                          Usar
                        </button>
                      </form>
                    )}

                    {company.owned && companies.length > 1 && (
                      <form action={archiveCompany}>
                        <input type="hidden" name="id" value={company.id} />
                        <button type="submit" className="btn btn-sm btn-danger-ghost">
                          Arquivar
                        </button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted small">Cadastre a primeira empresa abaixo.</p>
          )}

          <details className="company-new">
            <summary>+ Nova empresa</summary>
            <form action={addCompany} className="form-grid">
              <label className="field span-all">
                <span>Nome da empresa</span>
                <input name="name" placeholder="Ex.: Casa do Verde Materiais" maxLength={80} required />
              </label>
              <div className="span-all">
                <button type="submit" className="btn btn-primary">
                  Criar empresa
                </button>
              </div>
            </form>
          </details>
        </section>
      )}

      {canManage && archived.length > 0 && (
        <section className="card">
          <h2>Empresas arquivadas</h2>
          <p className="muted small">
            Fora do menu e dos pedidos novos. Os dados continuam guardados e voltam ao restaurar.
          </p>
          <ul className="company-list">
            {archived.map((company) => (
              <li key={company.id} className="company-row">
                <span className="company-row-name">{company.name || "Sem nome"}</span>
                <form action={restoreCompany}>
                  <input type="hidden" name="id" value={company.id} />
                  <button type="submit" className="btn btn-sm">
                    Restaurar
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      {active && canManage && (
        <section className="card">
          <h2>Empresa em uso</h2>
          <p className="muted small">
            A logo aparece no painel. Nos arquivos exportados sai só a sua logo, com a marca Gumô
            Flow no rodapé.
          </p>

          <CompanyForm
            key={active.id}
            id={active.id}
            name={active.name}
            hasLogo={active.hasLogo}
            version={active.version}
          />
        </section>
      )}

      {active && canManage && (
        <section className="card" id="tema">
          <h2>Aparência e tema</h2>
          <p className="muted small">
            Personalize o modo (claro ou escuro) e a cor de destaque do painel. A cor escolhida
            também acompanha a página pública dos pedidos enviados ao cliente.
          </p>

          <ThemeForm
            key={`theme-${active.id}-${active.themeMode}-${active.themeAccent}`}
            id={active.id}
            initialMode={active.themeMode}
            initialAccent={active.themeAccent}
          />
        </section>
      )}

      {active && canManage && (
        <section className="card" id="pix">
          <h2>Cobrança via Pix</h2>
          <p className="muted small">
            Gere QR Code padrão Banco Central (EMVCo) automaticamente nos PDFs e na página pública do
            pedido, com valor exato e código Pix Copia e Cola.
          </p>

          <PixForm
            key={`pix-${active.id}`}
            id={active.id}
            companyName={active.name}
            pixEnabled={Boolean(pixConfig?.pix_enabled)}
            pixKey={pixConfig?.pix_key ?? ""}
            pixName={pixConfig?.pix_name ?? ""}
            pixCity={pixConfig?.pix_city ?? ""}
            pixOnQuote={Boolean(pixConfig?.pix_on_quote)}
          />
        </section>
      )}

      <section className="card">
        <h2>Trocar senha</h2>
        <p className="muted small">As outras sessões desta conta serão encerradas.</p>

        <form action={changePassword} className="stack account-form">
          <label className="field">
            <span>Senha atual</span>
            <input type="password" name="current" autoComplete="current-password" required />
          </label>
          <label className="field">
            <span>Nova senha (mínimo 8 caracteres)</span>
            <input type="password" name="next" autoComplete="new-password" minLength={8} required />
          </label>
          <div>
            <button type="submit" className="btn btn-primary">
              Salvar nova senha
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Código de recuperação</h2>
        <p className="muted small">
          Se você esquecer a senha, troque por uma nova na tela de entrada com o e-mail e este
          código. Não precisa de e-mail nem de suporte. O código aparece uma vez só: anote e
          guarde fora do celular.
        </p>

        {codeDate ? (
          <p className="muted small">
            Código ativo desde {codeDate}. Ao gerar outro, o antigo deixa de valer.
          </p>
        ) : (
          <p className="muted small">Você ainda não criou um código de recuperação.</p>
        )}

        <RecoveryForm hasCode={Boolean(codeDate)} />
      </section>

      {active && canManage && (
        <section className="card">
          <h2>Backup dos dados</h2>
          <p className="muted small">
            Baixe uma planilha com os clientes, o catálogo e os pedidos da empresa em uso. Abra no
            Excel, no Google Planilhas ou guarde o arquivo como cópia de segurança.
          </p>
          <a href="/conta/backup" className="btn btn-primary" download>
            Baixar planilha (.csv)
          </a>
        </section>
      )}
    </>
  );
}
