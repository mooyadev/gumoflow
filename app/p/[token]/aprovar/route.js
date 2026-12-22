import { after } from "next/server";
import { getSessionSecret } from "@/lib/auth";
import { getRequestOrigin } from "@/lib/auth-session-core";
import { getDB } from "@/lib/db";
import { getCloudflareEnv } from "@/lib/gumo-ia";
import { handleQuoteApproval } from "@/lib/quote-radar";

export const runtime = "nodejs";

// Aceite do cliente pela página pública. Corpo JSON: { nome, observacao? }.
// Não converte o orçamento nem mexe em estoque: isso é do vendedor, no painel.
export async function POST(request, { params }) {
  const { token } = await params;
  const { status, body, retryAfterSec } = await handleQuoteApproval(await getDB(), {
    token,
    request,
    secret: await getSessionSecret(),
    appOrigin: getRequestOrigin(request, await getCloudflareEnv()),
    defer: (task) => after(task),
  });
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(retryAfterSec ? { "Retry-After": String(retryAfterSec) } : {}),
    },
  });
}
