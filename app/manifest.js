// Manifest do painel do lojista. As páginas do cliente final (/loja, /p) não o
// anunciam: ver CLIENT_PAGE_METADATA em lib/pwa-install.js.
export default function manifest() {
  return {
    // `id` é a identidade do app instalado. Mantém o valor implícito de quando
    // start_url era "/pedidos": trocar faria o Android tratar como outro app e
    // duplicar o ícone de quem já instalou. Não alterar.
    id: "/pedidos",
    name: "Gumô Flow — Vendas e estoque",
    short_name: "Gumô Flow",
    description: "Orçamentos, catálogo e estoque para qualquer ramo.",
    lang: "pt-BR",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#F7F8FC",
    theme_color: "#2563EB",
    categories: ["business", "productivity"],
    icons: [
      { src: "/brand/icone-192.png?v=flow4", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icone-512.png?v=flow4", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/brand/icone-maskable-192.png?v=flow4",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/brand/icone-maskable-512.png?v=flow4",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
