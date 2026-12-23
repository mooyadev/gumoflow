import Link from "next/link";
import { BrandLogo } from "@/app/(app)/brand-logo";
import { LandingFooter } from "./landing-footer";
import "@/app/landing.css";

// Termos de uso e Política de privacidade. O aviso de rascunho só sai depois da
// revisão jurídica, junto com os trechos "[A preencher: ...]" de lib/legal-content.js.
export function LegalPage({ title, sections }) {
  return (
    <div className="gf-land gf-legal">
      <header className="gf-land-top">
        <Link href="/" aria-label="Gumô Flow, página inicial">
          <BrandLogo width={134} height={32} maskId="gumoCutLegal" />
        </Link>
        <Link href="/login" className="btn">
          Entrar
        </Link>
      </header>

      <main className="gf-legal-main">
        <h1>{title}</h1>
        <div className="gf-legal-draft" role="note">
          <strong>Rascunho pendente de revisão jurídica</strong>
          <p>
            Este texto ainda não foi aprovado por um advogado e não vale como versão final. Os trechos
            marcados com &ldquo;A preencher&rdquo; estão em aberto.
          </p>
        </div>
        {sections.map((section, index) => (
          <section key={section.title}>
            <h2>
              {index + 1}. {section.title}
            </h2>
            {section.body.map((paragraph) => (
              <p key={paragraph}>
                {paragraph.split(/(\[A preencher: [^\]]+\])/).map((part, i) =>
                  i % 2 === 1 ? <mark key={i}>{part}</mark> : part,
                )}
              </p>
            ))}
          </section>
        ))}
      </main>

      <LandingFooter />
    </div>
  );
}
