// Push opcional via ntfy (https://ntfy.sh) para o dono da empresa — v1.19.0, ADR-022.
//
// Sempre "best-effort": `sendNtfy` nunca lança e desiste depois de um tempo curto.
// Quem conhece o tópico consegue ler as mensagens, então ele é tratado como segredo
// (nunca vai para rota pública e aparece mascarado na tela) e o texto do push não
// leva nome de cliente, valor nem o link público.

const NTFY_ENDPOINT = "https://ntfy.sh/";
export const NTFY_TIMEOUT_MS = 2500;
export const NTFY_TOPIC_MIN = 8;

/** Aceita o nome do tópico ou o endereço completo do ntfy.sh. Devolve "" se inválido. */
export function normalizeNtfyTopic(value) {
  const topic = String(value ?? "")
    .trim()
    .replace(/^(?:https?:\/\/)?ntfy\.sh\//i, "");
  return /^[A-Za-z0-9_-]{8,64}$/.test(topic) ? topic : "";
}

/** Só os 3 últimos caracteres ficam visíveis. */
export function maskNtfyTopic(value) {
  const topic = String(value ?? "");
  return topic ? `••••••••${topic.slice(-3)}` : "";
}

/** Envia o push. → true se o ntfy aceitou; false em qualquer falha (sem lançar). */
export async function sendNtfy(
  { topic: rawTopic, title, message, click, tags = [] },
  { fetchImpl = globalThis.fetch, timeoutMs = NTFY_TIMEOUT_MS } = {},
) {
  const topic = normalizeNtfyTopic(rawTopic);
  if (!topic) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(NTFY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic, title, message, click, tags }),
      signal: controller.signal,
    });
    return Boolean(response?.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
