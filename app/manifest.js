export default function manifest() {
  return {
    name: "Gumô Flow — Vendas e estoque",
    short_name: "Gumô Flow",
    description: "Orçamentos, catálogo e estoque para qualquer ramo.",
    lang: "pt-BR",
    start_url: "/pedidos",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f7f8fc",
    theme_color: "#2563eb",
    icons: [
      { src: "/brand/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/brand/icone-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
