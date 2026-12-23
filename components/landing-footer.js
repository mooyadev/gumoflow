import Link from "next/link";

// Rodapé da página de venda e dos documentos legais.
export function LandingFooter() {
  return (
    <footer className="gf-land-foot">
      <span>© 2026 Gumô Flow, da Gumô Vibe Tech</span>
      <nav aria-label="Links do rodapé">
        <Link href="/termos">Termos de uso</Link>
        <Link href="/privacidade">Política de privacidade</Link>
        <a href="mailto:suporte@gumovibetech.com.br">suporte@gumovibetech.com.br</a>
      </nav>
    </footer>
  );
}
