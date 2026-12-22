import { readFileSync } from "node:fs";

let cachedVersion = "1.20.0";
try {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  if (typeof pkg?.version === "string" && pkg.version.trim()) {
    cachedVersion = pkg.version.trim();
  }
} catch {
  // Em runtime Workers (bundle sem fs), usa a versão sincronizada abaixo.
}

export const HEALTH_PRODUCT = "gumoflow";
export const HEALTH_DOMAIN = "flow.gumovibetech.com.br";
export const HEALTH_VERSION = cachedVersion;

/**
 * Monta o payload público padrão de GET /api/health (zero dados sensíveis).
 */
export function buildHealthPayload(now = new Date()) {
  const timestamp = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  return {
    status: "ok",
    product: HEALTH_PRODUCT,
    version: HEALTH_VERSION,
    domain: HEALTH_DOMAIN,
    timestamp,
  };
}
