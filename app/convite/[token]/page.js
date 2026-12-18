import { FlowStatusScreen } from "@/components/flow-status-screen";

// Convite legado desativado na v1.6.5. Os links antigos (/convite/<token>, 30 dias,
// sem e-mail) não criam mais login nem senha: o token não é lido nem validado.
// O único fluxo de convite é o unificado via Resend (link /redefinir-senha, 48h).
export const metadata = {
  title: "Convite expirado — Gumô Flow",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function LegacyInvitePage() {
  return (
    <FlowStatusScreen
      eyebrow="Convite"
      title="Este link de convite não vale mais"
      description="Os convites agora chegam por e-mail, com um link seguro válido por 48 horas. Peça um novo convite a quem administra o Gumô Flow da sua empresa. Se você já tem acesso, entre com seu e-mail e senha."
      primaryAction={{ href: "/login", label: "Ir para o login" }}
      secondaryAction={{ href: "/esqueci-senha", label: "Esqueci minha senha" }}
    />
  );
}
