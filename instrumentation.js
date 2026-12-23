import { reportServerError } from "@/lib/report-error";

// Erro não tratado em página, rota ou Server Action. `routePath` é o padrão da rota
// (/p/[token]); `request.path` traz token e parâmetros e não é usado.
export function onRequestError(error, request, context) {
  reportServerError(error, { route: context?.routePath, method: request?.method, headers: request?.headers });
}
