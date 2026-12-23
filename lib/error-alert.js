// Aviso de erro 5xx por e-mail (Resend), para quem opera o Gumô Flow. ADR-030.
//
// Todo erro vira uma linha JSON no log. O e-mail só sai com RESEND_API_KEY e ALERT_EMAIL.
// Só entram ambiente, rota, método, status, erro sanitizado, requestId e horário: nunca
// corpo, cabeçalhos, endereço com parâmetros nem dados de quem usava o sistema.

import { sendResendEmail } from "./email-resend.js";

export const ALERT_COOLDOWN_MS = 15 * 60_000;
export const ALERT_TIMEOUT_MS = 2500;
export const ALERT_MAX_PER_HOUR = 10; // a cota do Resend também serve aos convites
const HOUR_MS = 60 * 60_000;
const DB_TIMEOUT_MS = 1000;
const IGNORED_DIGEST = /^(?:NEXT_|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT)/;
const sharedMemory = new Map();

const RULES = [
  // Trecho entre aspas costuma ser dado digitado; o nome do campo em "(reading 'x')" fica.
  [/(?<!reading |setting )(["'`])(?:(?!\1).)*\1/g, "[texto]"],
  [/\b(?:set-)?cookie\s*[:=].*/gi, "cookie=[oculto]"],
  [/\b(?:bearer|basic)\s+\S+/gi, "[oculto]"],
  [/\b([\w-]*(?:senha|password|passwd|secret|segredo|token|authorization|api[_-]?key|session|hash|cpf|cnpj|phone|telefone|whatsapp|email))\s*[:=]\s*\S+/gi, "$1=[oculto]"],
  [/[^\s@<>()[\]]+@[^\s@<>()[\]]+/g, "[e-mail]"],
  [/\bhttps?:\/\/\S+/gi, "[link]"],
  [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g, "[token]"],
  [/\+?\(?\d(?:[\s().\/-]*\d){7,}/g, "[número]"],
  [/\b(?=[\w-]*\d)[\w-]{20,}/g, "[token]"],
];

/** Mensagem sem e-mail, documento, telefone, credencial nem conteúdo entre aspas. */
export function sanitizeErrorText(value, max = 500) {
  let text = String(value ?? "").slice(0, 4000).replace(/[\r\n\t]+/g, " ");
  // As chaves sensíveis vêm primeiro: a senha pode ter aspas no meio.
  for (const [pattern, replacement] of [RULES[1], RULES[2], RULES[3], RULES[0], ...RULES.slice(4)]) {
    text = text.replace(pattern, replacement);
  }
  return text.trim().slice(0, max);
}

/** Só as linhas "at função (arquivo:linha:coluna)", sem pasta nem endereço. */
export function sanitizeStack(stack, maxFrames = 8) {
  const frames = [];
  for (const line of String(stack ?? "").split("\n")) {
    const match = /^\s*at (?:(.*?) \()?([^()]*?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!match) continue;
    const [, fn, location, row, column] = match;
    const file = /^(?:https?):/.test(location) ? "[link]" : location.split(/[\\/]/).pop().split("?")[0];
    const safeFile = /^[\w.$[\]()-]{1,80}$/.test(file) ? file : "[arquivo]";
    const safeFn = fn && /^[\w.$<>[\] ]{1,80}$/.test(fn) ? fn : "";
    frames.push(`at ${safeFn ? `${safeFn} (${safeFile}:${row}:${column})` : `${safeFile}:${row}:${column}`}`);
    if (frames.length === maxFrames) break;
  }
  return frames.join("\n");
}

function describe({ error, route, method, status, requestId, environment }, nowMs) {
  const isError = error && typeof error === "object";
  const name = isError ? String(error.name || "Error") : "Error";
  return {
    event: "server_error",
    environment: environment || "desconhecido",
    // `route` é o padrão da rota (/p/[token]), nunca o endereço visitado.
    route: String(route || "desconhecida").split(/[?#]/)[0].slice(0, 160),
    method: /^[A-Z]{3,7}$/.test(method) ? method : "-",
    status: Number(status) || 500,
    error: /^\w{1,60}$/.test(name) ? name : "Error",
    message: sanitizeErrorText(isError ? error.message : error),
    stack: sanitizeStack(isError ? error.stack : ""),
    requestId: /^[0-9a-f]{8,40}(?:-[A-Z]{3})?$/.test(requestId) ? requestId : "-",
    at: new Date(nowMs).toISOString(),
  };
}

async function signatureOf(report) {
  const source = [report.route, report.error, report.message.replace(/\d+/g, "#")].join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

const sqlDate = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

/** Reserva o envio no D1, atômico entre isolates. Usa a tabela `auth_rate_limits`. */
async function claimInDb(db, signature, nowMs) {
  const now = sqlDate(nowMs);
  const won = await db
    .prepare(
      `INSERT INTO auth_rate_limits (key, attempts, window_started_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET window_started_at = excluded.window_started_at WHERE window_started_at <= ?
       RETURNING key`,
    )
    .bind(`alert:${signature}`, now, sqlDate(nowMs - ALERT_COOLDOWN_MS))
    .first();
  if (!won) return "cooldown";
  const hourAgo = sqlDate(nowMs - HOUR_MS);
  const total = await db
    .prepare(
      `INSERT INTO auth_rate_limits (key, attempts, window_started_at) VALUES ('alert-total', 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = CASE WHEN window_started_at <= ? THEN 1 ELSE attempts + 1 END,
         window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
       RETURNING attempts`,
    )
    .bind(now, hourAgo, hourAgo)
    .first();
  await db.prepare("DELETE FROM auth_rate_limits WHERE key >= 'alert:' AND key < 'alert;' AND window_started_at <= ?").bind(hourAgo).run();
  return Number(total?.attempts) > ALERT_MAX_PER_HOUR ? "hourly_limit" : null;
}

async function blockedBy({ db, memory, signature, nowMs }) {
  if (nowMs - (memory.get(signature) ?? -Infinity) < ALERT_COOLDOWN_MS) return "cooldown";
  if (memory.size >= 200) memory.clear();
  memory.set(signature, nowMs);
  if (!db) return null;
  let timer;
  try {
    const timeout = new Promise((resolve) => (timer = setTimeout(resolve, DB_TIMEOUT_MS, null)));
    return await Promise.race([claimInDb(db, signature, nowMs), timeout]);
  } catch {
    return null; // o erro pode ser o próprio banco: avisa e fica só com a memória
  } finally {
    clearTimeout(timer);
  }
}

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function buildEmail(report) {
  const when = new Date(report.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const facts = [
    ["Ambiente", report.environment],
    ["Rota", `${report.method} ${report.route}`],
    ["Status", report.status],
    ["Erro", `${report.error}: ${report.message}`],
    ["requestId", report.requestId],
    ["Horário", `${when} (Brasília)`],
  ];
  const note = "Repetições do mesmo erro nesta rota ficam sem novo aviso por 15 minutos. Detalhes no log do Worker, pelo requestId.";
  return {
    subject: `[Gumô Flow] Erro ${report.status} em ${report.route} (${report.environment})`,
    text: [...facts.map(([k, v]) => `${k}: ${v}`), "", report.stack, "", note].join("\n"),
    html: `<div style="font-family:sans-serif;color:#09090F;max-width:640px"><h1 style="font-size:18px">Erro no Gumô Flow</h1>
<table cellpadding="4" style="font-size:14px">${facts.map(([k, v]) => `<tr><td style="color:#52526B;vertical-align:top">${k}</td><td>${escapeHtml(v)}</td></tr>`).join("")}</table>
<pre style="font-size:12px;background:#F7F8FC;padding:12px;white-space:pre-wrap">${escapeHtml(report.stack)}</pre>
<p style="font-size:12px;color:#52526B">${note}</p></div>`,
  };
}

/** Registra o erro e, se couber, manda o e-mail. Nunca lança. → { emailed, reason? } */
export async function notifyServerError(
  input,
  { env = {}, db = null, memory = sharedMemory, fetchImpl = globalThis.fetch, nowMs = Date.now(), timeoutMs = ALERT_TIMEOUT_MS, log = console.error } = {},
) {
  try {
    if (IGNORED_DIGEST.test(String(input.error?.digest ?? ""))) return { emailed: false, reason: "ignored" };
    const report = describe(input, nowMs);
    log(JSON.stringify(report));

    const to = String(env?.ALERT_EMAIL ?? "").trim();
    if (!to || !String(env?.RESEND_API_KEY ?? "").trim()) return { emailed: false, reason: "not_configured" };
    const blocked = await blockedBy({ db, memory, signature: await signatureOf(report), nowMs });
    if (blocked) return { emailed: false, reason: blocked };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const result = await sendResendEmail(
      { to, ...buildEmail(report) },
      { env, fetchImpl: (url, init) => fetchImpl(url, { ...init, signal: controller.signal }) },
    ).finally(() => clearTimeout(timer));
    if (!result.ok) log(JSON.stringify({ event: "server_error_alert_failed", reason: result.reason, status: result.status ?? null }));
    return result.ok ? { emailed: true } : { emailed: false, reason: result.reason };
  } catch {
    return { emailed: false, reason: "failed" };
  }
}
