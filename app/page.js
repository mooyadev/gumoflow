import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandLogo } from "@/app/(app)/brand-logo";
import { LandingFooter } from "@/components/landing-footer";
import { CheckIcon } from "@/components/icons";
import { getUser } from "@/lib/auth";
import { getRequestOrigin } from "@/lib/auth-session-core";
import { resolveCommercialContact } from "@/lib/commercial-contact";
import { getCloudflareEnv } from "@/lib/gumo-ia";
import { StandaloneRedirect } from "./standalone-redirect";
import "./landing.css";

export const dynamic = "force-dynamic";

const TITLE = "Gumô Flow — Orçamentos, pedidos e estoque para a sua loja";
const DESCRIPTION =
  "Monte o orçamento, envie o link pelo WhatsApp e acompanhe a aprovação, o estoque e os recebimentos em um só lugar.";

export function generateMetadata() {
  const origin = getRequestOrigin(null);
  const images = [{ url: `${origin}/brand/icone-512.png?v=flow4`, alt: "Gumô Flow" }];
  return {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: `${origin}/` },
    openGraph: {
      type: "website",
      locale: "pt_BR",
      siteName: "Gumô Flow",
      url: `${origin}/`,
      title: TITLE,
      description: DESCRIPTION,
      images,
    },
    twitter: { card: "summary", title: TITLE, description: DESCRIPTION, images },
  };
}

const STEPS = [
  {
    title: "Monte o orçamento",
    text: "Escolha o cliente e os produtos. Preço especial, atacado, frete e desconto entram na conta.",
  },
  {
    title: "Envie pelo WhatsApp",
    text: "O cliente abre um link com o nome e a logo da sua loja, confere os itens e aprova pelo celular.",
  },
  {
    title: "Converta em pedido",
    text: "O estoque baixa, as parcelas são geradas e você acompanha até a entrega.",
  },
];

const FEATURES = [
  {
    title: "Saiba quando o cliente abriu",
    text: "O orçamento mostra se já foi visto e quem aprovou. Dá para receber o aviso no celular.",
  },
  {
    title: "Catálogo online da loja",
    text: "Um link com seus produtos e fotos. O pedido do cliente chega pronto como orçamento.",
  },
  {
    title: "Pix no orçamento",
    text: "QR Code e Copia e Cola com o valor certo, usando a chave da sua loja.",
  },
  {
    title: "Estoque sem surpresa",
    text: "Cada pedido movimenta o estoque, e o produto no mínimo aparece em destaque.",
  },
  {
    title: "Contas a receber",
    text: "Veja o que vence hoje, o que atrasou e o que já entrou.",
  },
  {
    title: "Equipe com limites",
    text: "O vendedor faz orçamentos e pedidos. Financeiro, relatórios e preços abrem só para quem o dono liberar.",
  },
];

function ContactButton({ contact }) {
  const external = contact.kind === "whatsapp" ? { target: "_blank", rel: "noopener noreferrer" } : {};
  return (
    <a href={contact.href} className="btn btn-primary gf-land-cta" {...external}>
      {contact.label}
    </a>
  );
}

export default async function HomePage() {
  if (await getUser()) redirect("/pedidos");
  const contact = resolveCommercialContact({ ...process.env, ...(await getCloudflareEnv()) });

  return (
    <>
      <StandaloneRedirect />
      <div className="gf-land">
        <header className="gf-land-top">
          <BrandLogo width={134} height={32} maskId="gumoCutLand" />
          <Link href="/login" className="btn">
            Entrar
          </Link>
        </header>

        <main>
          <section className="gf-land-hero">
            <div>
              <h1>Do orçamento ao pedido, sem perder a venda no WhatsApp</h1>
              <p className="gf-land-lead">{DESCRIPTION}</p>
              <ContactButton contact={contact} />
              <p className="gf-land-note">O acesso é por convite: a gente cria sua conta com você.</p>
            </div>

            <figure className="gf-land-sample">
              <div className="gf-land-paper">
                <div className="gf-land-paper-head">
                  <strong>Orçamento nº 0042</strong>
                  <span className="badge badge-ok">
                    <CheckIcon size={13} /> Aprovado
                  </span>
                </div>
                <dl>
                  <div>
                    <dt>10 un. Tinta acrílica 18 L</dt>
                    <dd>R$ 2.890,00</dd>
                  </div>
                  <div>
                    <dt>4 un. Rolo de lã 23 cm</dt>
                    <dd>R$ 111,60</dd>
                  </div>
                  <div>
                    <dt>Frete</dt>
                    <dd>R$ 60,00</dd>
                  </div>
                  <div className="gf-land-paper-total">
                    <dt>Total</dt>
                    <dd>R$ 3.061,60</dd>
                  </div>
                </dl>
              </div>
              <figcaption>Exemplo ilustrativo do que o seu cliente recebe.</figcaption>
            </figure>
          </section>

          <section className="gf-land-block" aria-labelledby="como-funciona">
            <h2 id="como-funciona">Como funciona</h2>
            <ol className="gf-land-steps">
              {STEPS.map((step) => (
                <li key={step.title}>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </li>
              ))}
            </ol>
          </section>

          <section className="gf-land-block" aria-labelledby="recursos">
            <h2 id="recursos">O que vem junto</h2>
            <div className="gf-land-features">
              {FEATURES.map((feature) => (
                <div key={feature.title}>
                  <h3>{feature.title}</h3>
                  <p>{feature.text}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="gf-land-end">
            <h2>Quer ver funcionando com os seus produtos?</h2>
            <p>Conte o que a sua loja vende e mostramos o sistema para você.</p>
            <ContactButton contact={contact} />
          </section>
        </main>

        <LandingFooter />
      </div>
    </>
  );
}
