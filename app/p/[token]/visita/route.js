import { after } from "next/server";
import { getSessionSecret, SESSION_COOKIE } from "@/lib/auth";
import { getRequestOrigin } from "@/lib/auth-session-core";
import { getDB } from "@/lib/db";
import { getCloudflareEnv } from "@/lib/gumo-ia";
import { handleQuoteView } from "@/lib/quote-radar";

export const runtime = "nodejs";

// Radar "Quem abriu o orçamento": a página pública avisa daqui que foi aberta num
// navegador de verdade. A resposta é sempre 204, sem revelar se contou ou não.
export async function POST(request, { params }) {
  const { token } = await params;
  await handleQuoteView(await getDB(), {
    token,
    request,
    sessionCookie: request.cookies.get(SESSION_COOKIE)?.value,
    secret: await getSessionSecret(),
    appOrigin: getRequestOrigin(request, await getCloudflareEnv()),
    defer: (task) => after(task),
  });
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
