const { initOpenNextCloudflareForDev } = require("@opennextjs/cloudflare");

initOpenNextCloudflareForDev({ configPath: "./freebuff.wrangler.jsonc" });

/** @type {import('next').NextConfig} */
const nextConfig = {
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
