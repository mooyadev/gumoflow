import { LegalPage } from "@/components/legal-page";
import { PRIVACY_SECTIONS } from "@/lib/legal-content";

export const metadata = {
  title: "Política de privacidade — Gumô Flow",
  // Rascunho: fora de buscadores até a revisão jurídica.
  robots: { index: false, follow: true },
};

export default function PrivacyPage() {
  return <LegalPage title="Política de privacidade" sections={PRIVACY_SECTIONS} />;
}
