import { getCloudflareEnv } from "@/lib/gumo-ia";

/** Lê MICROSOFT_CLIENT_ID/SECRET do contexto Cloudflare (vars/secrets) com fallback em process.env. */
export async function getMicrosoftEnv() {
  const cfEnv = await getCloudflareEnv();
  const pick = (key) => {
    const fromCf = cfEnv?.[key];
    if (fromCf !== undefined && fromCf !== null && String(fromCf).trim()) return String(fromCf).trim();
    return String(process.env?.[key] || "").trim();
  };
  return {
    MICROSOFT_CLIENT_ID: pick("MICROSOFT_CLIENT_ID"),
    MICROSOFT_CLIENT_SECRET: pick("MICROSOFT_CLIENT_SECRET"),
  };
}
