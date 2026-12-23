import { getDB } from "@/lib/db";
import { getCloudflareEnv } from "@/lib/gumo-ia";
import { handleProvisionTenant } from "@/lib/provision-tenant";
import { reportServerStatus } from "@/lib/report-error";

export const dynamic = "force-dynamic";

const SECRET_KEYS = ["FLOW_PROVISION_TOKEN", "NUCLEO_SYNC_TOKEN", "RESEND_API_KEY", "RESEND_FROM"];

// Secrets do Worker (Cloudflare) com fallback em process.env (dev local).
async function resolveEnv() {
  const cfEnv = await getCloudflareEnv();
  const env = {};
  for (const key of SECRET_KEYS) {
    const value = cfEnv?.[key] ?? process.env?.[key];
    if (value !== undefined && value !== null && String(value).trim()) env[key] = String(value).trim();
  }
  return env;
}

// POST /api/internal/provision-tenant — provisionamento 1-clique chamado pelo Gumô Núcleo.
export async function POST(request) {
  const env = await resolveEnv();

  let db = null;
  // Só abre o banco depois que existe um token configurado; a validação do
  // Bearer acontece no handler antes de qualquer leitura ou escrita.
  if (env.FLOW_PROVISION_TOKEN || env.NUCLEO_SYNC_TOKEN) {
    try {
      db = await getDB();
    } catch {
      db = null;
    }
  }

  const result = await handleProvisionTenant(request, { db, env });
  // Sem token configurado o 503 é esperado e qualquer visitante o provocaria.
  if (env.FLOW_PROVISION_TOKEN || env.NUCLEO_SYNC_TOKEN) {
    reportServerStatus(result.status, result.body?.error, {
      route: "/api/internal/provision-tenant",
      method: "POST",
      headers: request.headers,
    });
  }
  return Response.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
