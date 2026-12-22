const { initOpenNextCloudflareForDev } = require("@opennextjs/cloudflare");

initOpenNextCloudflareForDev({ configPath: "./freebuff.wrangler.jsonc" });

// Página e PDF públicos do pedido (/p/[token]): a URL carrega o token de acesso.
// `no-referrer` impede que ele vaze para sites abertos a partir da página e
// `X-Robots-Tag` mantém página e PDF fora de buscadores.
const PUBLIC_ORDER_HEADERS = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      { source: "/p/:token", headers: PUBLIC_ORDER_HEADERS },
      { source: "/p/:token/:path*", headers: PUBLIC_ORDER_HEADERS },
      // Link leve do catálogo (/c/[token]): mesmo cuidado com o token na URL.
      { source: "/c/:token", headers: PUBLIC_ORDER_HEADERS },
      // Vitrine pública do catálogo online: noindex e no-referrer.
      { source: "/loja/:slug", headers: PUBLIC_ORDER_HEADERS },
      { source: "/loja/:slug/:path*", headers: PUBLIC_ORDER_HEADERS },
    ];
  },
  allowedDevOrigins: [process.env.PREVIEW_HOST].filter(Boolean),
  experimental: {
    serverActions: {
      // O proxy de pré-visualização troca o host. Sem isto, o login é recusado.
      allowedOrigins: [
        "localhost:3000",
        "127.0.0.1:3000",
        process.env.PREVIEW_HOST,
      ].filter(Boolean),
    },
  },
};

module.exports = nextConfig;
