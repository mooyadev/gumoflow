// Liga o aviso de erro ao pedido em andamento: ambiente, requestId e envio em segundo plano.
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { notifyServerError } from "./error-alert.js";

const PRODUCTION_HOST = "flow.gumovibetech.com.br";

function header(headers, name) {
  const value = typeof headers?.get === "function" ? headers.get(name) : headers?.[name];
  return String((Array.isArray(value) ? value[0] : value) ?? "");
}

function environmentOf(headers) {
  const host = header(headers, "host").split(":")[0];
  if (host === PRODUCTION_HOST) return "produção";
  return host === "localhost" || host === "127.0.0.1" ? "local" : "prévia";
}

/**
 * Avisa um erro 5xx sem atrasar a resposta. `route` é o padrão da rota, sem ids nem tokens.
 * Usa `env.DB` direto, e não `getDB()`: a falha pode ser justamente a do schema.
 */
export function reportServerError(error, { route, method, headers, status = 500 }) {
  let context = null;
  try {
    context = getCloudflareContext();
  } catch {
    // Fora do Worker (testes, `next start`): segue com as variáveis do processo.
  }
  const env = context?.env ?? process.env;
  const task = notifyServerError(
    { error, route, method, status, requestId: header(headers, "cf-ray"), environment: environmentOf(headers) },
    { env, db: context?.env?.DB ?? null },
  );
  // Sem waitUntil a promessa corre solta; notifyServerError nunca rejeita.
  if (typeof context?.ctx?.waitUntil === "function") context.ctx.waitUntil(task);
}

/** Para rotas que devolvem 5xx sem exceção (IA, provisionamento). */
export function reportServerStatus(status, message, info) {
  if (status >= 500) reportServerError(new Error(message || "Resposta de erro do servidor"), { ...info, status });
}
