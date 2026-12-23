import Link from "next/link";
import { companyLabel, resolveAccountSection } from "@/lib/account-sections";
import { InstallCard } from "../install-app";
import { requireUser } from "@/lib/auth";
import { getActiveCompany, listArchivedCompanies, listCompanies } from "@/lib/company";
import { get } from "@/lib/db";
import { maskNtfyTopic } from "@/lib/ntfy";
import { can, profileLabel } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { normalizeUserThemePref, USER_THEME_PREFS } from "@/lib/themes";
import {
  addCompany,
  archiveCompany,
  changePassword,
  restoreCompany,
  saveCompanyNtfy,
  saveUserTheme,
  setActiveCompany,
} from "./actions";
import CompanyForm from "./company-form";
import BackupRestore from "./backup-restore";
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
  cnpj: "CNPJ inválido. Confira os 14 dígitos (00.000.000/0000-00).",
  whatsapp: "WhatsApp inválido. Use DDD + número, ex.: (65) 99999-0000.",
  ntfy: "Tópico inválido. Use de 8 a 64 letras, números, hífen ou sublinhado, sem espaços.",
  "cnpj-em-uso": "Este CNPJ já está cadastrado em outra empresa do Gumô Flow. Fale com o suporte se a empresa for sua.",
};

const OKS = {
  senha: "Senha alterada.",
  empresa: "Empresa salva.",
  arquivada: "Empresa arquivada. Os dados continuam guardados.",
  restaurada: "Empresa de volta à lista.",
  pix: "Configuração de Pix salva.",
  ntfy: "Avisos no celular ativados.",
  "ntfy-removido": "Avisos no celular desativados.",
  tema: "Tema da empresa salvo.",
  "tema-pessoal": "Sua aparência foi salva. Vale só para o seu login.",
};

export default async function AccountPage({ searchParams }) {
  const user = await requireUser();
  const companies = await listCompanies(user.id);
  const active = await getActiveCompany(user.id);
  const access = active ? await getCompanyAccess(user, active.id) : null;
  const canManage = can(access, "configuracoes");
  const archived = await listArchivedCompanies(user.id);
  const pixConfig =
    active && canManage
      ? await get(
          "SELECT pix_enabled, pix_key, pix_name, pix_city, pix_on_quote, ntfy_topic FROM companies WHERE id = ?",
          [active.id],
        )
      : null;
  // O tópico é um segredo: daqui para a tela só vai a versão mascarada.
  const ntfyMasked = maskNtfyTopic(pixConfig?.ntfy_topic);
  const recovery = await get("SELECT recovery_created_at FROM users WHERE id = ?", [user.id]);
  // CNPJ da empresa em uso (companies.cnpj, só dígitos; coluna criada na v1.9.0).
  const companyRow = active
    ? await get("SELECT cnpj, whatsapp FROM companies WHERE id = ?", [active.id]).catch(() => null)
    : null;
  const companyCnpj = companyRow?.cnpj || "";
  const companyWhatsapp = companyRow?.whatsapp || "";
  const codeDate = recovery?.recovery_created_at
    ? recovery.recovery_created_at.slice(0, 10).split("-").reverse().join("/")
    : "";
  const params = await searchParams;
  const error = ERRORS[params?.erro];
  const ok = OKS[params?.ok];
  const section = resolveAccountSection(params?.secao, canManage);
  const activeName = companyLabel(active?.name);
  const roleLabel = active ? profileLabel(access?.role) : "";

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{section === "empresa" ? "Configurações da empresa" : "Meu perfil e senha"}</h1>
          <p className="muted">
            {section === "empresa"
              ? `${activeName} · vale para toda a equipe desta empresa`
              : `${user.name} · ${user.email} · só para o seu login`}
          </p>
        </div>
      </div>

      <nav className="gf-account-tabs" aria-label="Seções da conta">
        <Link
          href="/conta?secao=empresa"
          className={`gf-account-tab${section === "empresa" ? " is-active" : ""}`}
          aria-current={section === "empresa" ? "page" : undefined}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 21h18" />
            <path d="M5 21V7l8-4v18" />
            <path d="M19 21V11l-6-4" />
          </svg>
          <span>
            <strong>Empresa</strong>
            <small>{activeName}</small>
          </span>
        </Link>
        <Link
          href="/conta?secao=perfil"
          className={`gf-account-tab${section === "perfil" ? " is-active" : ""}`}
          aria-current={section === "perfil" ? "page" : undefined}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 8 0 0 1 16 0" />
          </svg>
          <span>
            <strong>Meu perfil e senha</strong>
            <small>{user.name}</small>
          </span>
        </Link>
      </nav>

      {ok && <p className="ok">{ok}</p>}
      {error && <p className="alert">{error}</p>}

      {section === "empresa" && (
      <>
      {!canManage && (
        <p className="muted small">
          Os dados da empresa, Pix, tema e backup ficam com o dono. Para mudar o que você acessa,
          fale com quem cuida da equipe.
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
                        {companyLabel(company.name).charAt(0).toUpperCase()}
                      </span>
                    )}

                    <span className="company-row-name">{companyLabel(company.name)}</span>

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
                <span className="company-row-name">{companyLabel(company.name)}</span>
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
            cnpj={companyCnpj}
            whatsapp={companyWhatsapp}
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
            também acompanha a página pública dos pedidos enviados ao cliente. Quem escolheu uma
            aparência pessoal em Meu perfil continua vendo o próprio modo.
          </p>

          <ThemeForm
            key={`theme-${active.id}-${active.themeMode}-${active.themeAccent}`}
            id={active.id}
            initialMode={active.themeMode}
            initialAccent={active.themeAccent}
            userPref={normalizeUserThemePref(user.themePref)}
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

      {active && canManage && (
        <section className="card" id="avisos">
          <h2>Avisos no celular</h2>
          <p className="muted small">
            Receba um aviso quando o cliente abrir um orçamento pela primeira vez e quando ele
            aprovar. Instale o aplicativo gratuito ntfy, assine um tópico com um nome difícil de
            adivinhar e informe o mesmo nome aqui. Quem souber o nome do tópico consegue ler os
            avisos; eles trazem só o número do orçamento.
          </p>
          <form action={saveCompanyNtfy} className="stack account-form">
            <input type="hidden" name="id" value={active.id} />
            <label className="field">
              <span>Tópico do ntfy (opcional)</span>
              <input
                name="ntfy_topic"
                placeholder={ntfyMasked || "Ex.: minha-loja-7k2p9x"}
                maxLength={90}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
              {ntfyMasked && (
                <small className="muted">
                  Ativo: <span className="mono">{ntfyMasked}</span>. Digite outro nome para trocar.
                </small>
              )}
            </label>
            <div className="actions">
              <button type="submit" className="btn btn-primary">
                Salvar avisos
              </button>
              {ntfyMasked && (
                <button type="submit" name="remover" value="1" className="btn btn-danger-ghost">
                  Desativar
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {active && canManage && (
        <section className="card" id="backup">
          <h2>Backup dos dados</h2>
          <p className="muted small">
            O backup completo guarda produtos, preços de atacado, clientes, pedidos, parcelas e
            configurações, e pode ser restaurado aqui. As fotos dos produtos não entram no arquivo.
            Ele tem dados de clientes: guarde em lugar seguro.
          </p>
          <div className="actions gf-backup-actions">
            <a href="/conta/backup/completo" className="btn btn-primary" download>
              Baixar backup completo (.json)
            </a>
            <a href="/conta/backup" className="btn" download>
              Baixar planilha (.csv)
            </a>
          </div>
          <BackupRestore key={`backup-${active.id}`} companyId={active.id} companyName={activeName} />
        </section>
      )}
      </>
      )}

      {section === "perfil" && (
      <>
      <section className="card" id="perfil">
        <h2>Meus dados</h2>
        <p className="muted small">Informações pessoais deste login. Não mudam nada na empresa.</p>
        <dl className="gf-profile-facts">
          <div>
            <dt>Nome</dt>
            <dd>{user.name}</dd>
          </div>
          <div>
            <dt>E-mail de acesso</dt>
            <dd>{user.email}</dd>
          </div>
          {active && (
            <div>
              <dt>Perfil em {activeName}</dt>
              <dd>{roleLabel}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className="card" id="aparencia">
        <h2>Minha aparência</h2>
        <p className="muted small">
          Escolha como o painel aparece para você. Vale só para o seu login, em qualquer empresa.
          A cor de destaque continua sendo a da empresa.
        </p>
        <form action={saveUserTheme} className="stack account-form">
          <fieldset className="gf-user-theme" aria-label="Modo de aparência">
            {USER_THEME_PREFS.map((option) => (
              <label key={option.id || "empresa"} title={option.description}>
                <input
                  type="radio"
                  name="theme_mode"
                  value={option.id}
                  defaultChecked={normalizeUserThemePref(user.themePref) === option.id}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>
          <div>
            <button type="submit" className="btn btn-primary">
              Salvar aparência
            </button>
          </div>
        </form>
      </section>

      <InstallCard />

      <section className="card" id="senha">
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

      </>
      )}
    </>
  );
}
