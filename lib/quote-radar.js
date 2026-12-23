// Radar "Quem abriu o orçamento" e aprovação digital do cliente — v1.19.0, ADR-022.
//
// Núcleo das rotas públicas POST /p/[token]/visita e POST /p/[token]/aprovar, com o
// banco, o fetch do ntfy e o agendamento do push injetados (testável em Node).

import { checkRateLimits, recordRateLimitAttempt } from "./auth-email.js";
import {
  DEFAULT_APP_ORIGIN,
  extractSessionToken,
  getClientIp,
  hashSessionToken,
} from "./auth-session-core.js";
import { orderNumber } from "./format.js";
import { sendNtfy } from "./ntfy.js";
import { todayInSaoPaulo } from "./order-commercial.js";
import { sha256Hex } from "./password.js";
import { approvePublicQuoteCore, normalizeShareToken, SHARE_LINK_ACTIVE_SQL } from "./share-link.js";

export const VIEW_DEBOUNCE_SECONDS = 60;
export const APPROVAL_MAX_ATTEMPTS = 10;
export const APPROVAL_WINDOW_MS = 60 * 60 * 1000;

// Robôs, prévias de link e clientes de linha de comando. `(?<!cu)bot` deixa passar os
// celulares da marca CUBOT; os navegadores embutidos do Facebook/Instagram (FBAV,
// Instagram) são pessoas e não entram aqui.
const AUTOMATED_UA =
  /(?<!cu)bot\b|slackbot|telegrambot|^\s*whatsapp\/|facebookexternalhit|facebookcatalog|meta-external|slack-imgproxy|skypeuripreview|google-inspectiontool|googleother|crawler|spider|headless|lighthouse|^(?:curl|wget|python|go-http-client|node|axios|java|okhttp|postman)/i;
const PREFETCH_HEADERS = ["purpose", "sec-purpose", "x-purpose", "x-moz"];

/** Acesso que não é uma pessoa abrindo o link (robô, prévia, HEAD ou prefetch). */
export function isAutomatedVisit({ method, headers }) {
  if (String(method ?? "").toUpperCase() === "HEAD") return true;
  if (headers.get("next-router-prefetch")) return true;
  if (PREFETCH_HEADERS.some((name) => /prefetch|prerender|preview/i.test(headers.get(name) ?? ""))) return true;
  const userAgent = headers.get("user-agent") ?? "";
  return !userAgent.trim() || AUTOMATED_UA.test(userAgent);
}

/**
 * SHA-256 do IP. O segredo do servidor entra no cálculo porque o espaço de IPv4 é
 * pequeno: sem ele, dá para descobrir o IP testando todos.
 */
export function hashVisitorIp(ip, secret = "") {
  return sha256Hex(`gumo-flow:visitante:${secret}:${ip}`);
}

/** A sessão do cookie é de alguém (dono ou convidado) desta empresa? */
async function isCompanyTeamSession(db, { sessionCookie, secret, companyId }) {
  const token = await extractSessionToken(sessionCookie, secret);
  if (!token) return false;
  const row = await db
    .prepare(
      `SELECT 1 AS found
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN companies co ON co.id = ?
        WHERE s.token = ? AND s.expires_at > datetime('now') AND u.active = 1
          AND (co.user_id = u.id OR EXISTS (
                SELECT 1 FROM company_users m WHERE m.company_id = co.id AND m.user_id = u.id AND m.active = 1
              ))`,
    )
    .bind(companyId, await hashSessionToken(token))
    .first();
  return Boolean(row);
}

const runNow = (task) => task();

/**
 * Registra uma abertura real do orçamento pelo link público.
 * `defer` agenda o push para depois da resposta (na rota, `after` do Next).
 * → { counted: true, viewCount } | { counted: false, reason }
 */
export async function handleQuoteView(
  db,
  {
    token: rawToken,
    request,
    sessionCookie = "",
    secret = "",
    nowMs = Date.now(),
    appOrigin = DEFAULT_APP_ORIGIN,
    fetchImpl,
    ntfyTimeoutMs,
    defer = runNow,
  },
) {
  if (isAutomatedVisit(request)) return { counted: false, reason: "automated" };
  const token = normalizeShareToken(rawToken);
  if (!token) return { counted: false, reason: "not_found" };

  const order = await db
    .prepare(
      `SELECT o.id, o.company_id, o.number, co.ntfy_topic
         FROM orders o
         JOIN companies co ON co.id = o.company_id
        WHERE o.share_token = ? AND o.status = 'orcamento'
          AND ${SHARE_LINK_ACTIVE_SQL} AND co.archived_at IS NULL`,
    )
    .bind(token)
    .first();
  if (!order) return { counted: false, reason: "not_found" };
  const orderId = Number(order.id);
  const companyId = Number(order.company_id);

  if (await isCompanyTeamSession(db, { sessionCookie, secret, companyId })) {
    return { counted: false, reason: "team" };
  }

  // Debounce atômico: só uma requisição por (pedido, IP) vence a cada janela.
  const now = new Date(nowMs).toISOString().replace("T", " ").slice(0, 19);
  const claimed = await db
    .prepare(
      `INSERT INTO quote_view_hits (order_id, company_id, ip_hash, counted_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(order_id, ip_hash) DO UPDATE SET counted_at = excluded.counted_at
        WHERE quote_view_hits.counted_at <= datetime(excluded.counted_at, ?)
       RETURNING order_id`,
    )
    .bind(orderId, companyId, await hashVisitorIp(getClientIp(request), secret), now, `-${VIEW_DEBOUNCE_SECONDS} seconds`)
    .first();
  if (!claimed) return { counted: false, reason: "debounce" };

  // `updated_at` fica como está: abrir o link não é atividade da empresa (ADR-016).
  const updated = await db
    .prepare(
      `UPDATE orders
          SET viewed_at = COALESCE(viewed_at, ?), last_viewed_at = ?, view_count = view_count + 1
        WHERE id = ? AND company_id = ?
        RETURNING view_count`,
    )
    .bind(now, now, orderId, companyId)
    .first();
  // Os hashes só servem para o debounce: os do dia anterior são descartados.
  await db
    .prepare("DELETE FROM quote_view_hits WHERE company_id = ? AND counted_at < datetime(?, '-1 day')")
    .bind(companyId, now)
    .run();

  const viewCount = Number(updated?.view_count ?? 0);
  if (viewCount === 1 && order.ntfy_topic) {
    await defer(() =>
      sendNtfy(
        {
          topic: order.ntfy_topic,
          title: "Orçamento aberto pelo cliente",
          message: `O orçamento #${orderNumber(order.number)} foi aberto pela primeira vez.`,
          click: `${appOrigin}/pedidos/${orderId}`,
          tags: ["eyes"],
        },
        { fetchImpl, timeoutMs: ntfyTimeoutMs },
      ),
    );
  }
  return { counted: true, viewCount };
}

const APPROVAL_ERRORS = {
  not_found: [404, "Este link não está mais disponível. Peça um novo à empresa."],
  name: [400, "Informe o nome de quem está aprovando."],
  expired: [409, "A validade deste orçamento venceu. Peça uma atualização à empresa."],
  not_quote: [409, "Este orçamento não está mais aberto para aprovação."],
};

/**
 * Aprovação do cliente pela página pública. Corpo: { nome, observacao? }.
 * → { status, body, retryAfterSec? } pronto para virar resposta HTTP.
 */
export async function handleQuoteApproval(
  db,
  {
    token,
    request,
    secret = "",
    nowMs = Date.now(),
    appOrigin = DEFAULT_APP_ORIGIN,
    fetchImpl,
    ntfyTimeoutMs,
    defer = runNow,
  },
) {
  const ipHash = await hashVisitorIp(getClientIp(request), secret);
  const rateKey = [{ key: `quote-approve:ip:${ipHash}`, maxAttempts: APPROVAL_MAX_ATTEMPTS }];
  const rate = await checkRateLimits(db, rateKey, { nowMs });
  if (rate.blocked) {
    return {
      status: 429,
      retryAfterSec: rate.retryAfterSec,
      body: {
        ok: false,
        reason: "rate_limit",
        error: `Muitas tentativas. Tente de novo em ${Math.ceil(rate.retryAfterSec / 60)} minuto(s).`,
      },
    };
  }
  await recordRateLimitAttempt(db, rateKey, { nowMs, windowMs: APPROVAL_WINDOW_MS });

  const input = await request.json().catch(() => null);
  const result = await approvePublicQuoteCore(db, token, {
    approvedBy: input?.nome,
    note: input?.observacao,
    ipHash,
    today: todayInSaoPaulo(new Date(nowMs)),
  });
  if (!result.ok) {
    const [status, error] = APPROVAL_ERRORS[result.reason];
    return { status, body: { ok: false, reason: result.reason, error } };
  }

  if (!result.alreadyApproved) {
    const company = await db
      .prepare("SELECT ntfy_topic FROM companies WHERE id = ?")
      .bind(result.companyId)
      .first();
    if (company?.ntfy_topic) {
      await defer(() =>
        sendNtfy(
          {
            topic: company.ntfy_topic,
            title: "Orçamento aprovado pelo cliente",
            message: `O orçamento #${orderNumber(result.number)} foi aprovado. Abra para converter em pedido.`,
            click: `${appOrigin}/pedidos/${result.orderId}`,
            tags: ["white_check_mark"],
          },
          { fetchImpl, timeoutMs: ntfyTimeoutMs },
        ),
      );
    }
  }
  return { status: 200, body: { ok: true, alreadyApproved: result.alreadyApproved } };
}

/**
 * Selo do radar no painel, só para orçamento aberto:
 * "approved" | "viewed" | "unopened" (link criado, sem abertura registrada) | null.
 */
export function quoteRadarState(order) {
  if (order?.status !== "orcamento") return null;
  if (order.client_approved_at) return "approved";
  if (Number(order.view_count) > 0) return "viewed";
  return Number(order.has_share) === 1 ? "unopened" : null;
}
