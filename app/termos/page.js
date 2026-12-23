import { LegalPage } from "@/components/legal-page";
import { TERMS_SECTIONS } from "@/lib/legal-content";

export const metadata = {
  title: "Termos de uso — Gumô Flow",
  // Rascunho: fora de buscadores até a revisão jurídica.
  robots: { index: false, follow: true },
};

export default function TermsPage() {
  return <LegalPage title="Termos de uso" sections={TERMS_SECTIONS} />;
}
