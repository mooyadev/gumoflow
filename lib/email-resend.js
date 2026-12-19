import { getCloudflareEnv } from "./gumo-ia.js";

export const RESEND_API_URL = "https://api.resend.com/emails";
export const DEFAULT_RESEND_FROM = "Gumô Flow <suporte@gumovibetech.com.br>";
const ACCENT_HEX = "#2563EB";
const PRODUCT_NAME = "Gumô Flow";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readEnvValue(cfEnv, key, allowProcessFallback = true) {
  const fromCf = cfEnv?.[key];
  if (fromCf !== undefined && fromCf !== null && String(fromCf).trim().length > 0) {
    return String(fromCf).trim();
  }
  if (allowProcessFallback) {
    const fromProc = process.env?.[key];
    if (fromProc !== undefined && fromProc !== null && String(fromProc).trim().length > 0) {
      return String(fromProc).trim();
    }
  }
  return "";
}

export async function resolveResendConfig(envOverride = null) {
  const cfEnv = envOverride !== null ? envOverride : await getCloudflareEnv();
  const allowProcessFallback = envOverride === null;
  const apiKey = readEnvValue(cfEnv, "RESEND_API_KEY", allowProcessFallback);
  const from = readEnvValue(cfEnv, "RESEND_FROM", allowProcessFallback) || DEFAULT_RESEND_FROM;
  return {
    apiKey,
    from,
    configured: Boolean(apiKey),
  };
}

function buildEmailLayout({ eyebrow, title, greeting, intro, ctaLabel, actionUrl, expiryNote, footerNote }) {
  const safeEyebrow = escapeHtml(eyebrow);
  const safeTitle = escapeHtml(title);
  const safeGreeting = escapeHtml(greeting);
  const safeIntro = escapeHtml(intro);
  const safeCta = escapeHtml(ctaLabel);
  const safeUrl = escapeHtml(actionUrl);
  const safeExpiry = escapeHtml(expiryNote);
  const safeFooter = escapeHtml(footerNote);

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F7F8FC;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#09090F;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F7F8FC;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB;">
          <tr>
            <td style="background-color:#09090F;padding:28px 32px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#93C5FD;margin-bottom:8px;">
                ${safeEyebrow}
              </div>
              <div style="font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;line-height:1.25;">
                ${PRODUCT_NAME}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 12px;font-size:20px;font-weight:800;color:#09090F;letter-spacing:-0.02em;line-height:1.3;">
                ${safeTitle}
              </h1>
              <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#09090F;">
                ${safeGreeting}
              </p>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.65;color:#52526B;">
                ${safeIntro}
              </p>
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
                <tr>
                  <td style="border-radius:12px;background-color:${ACCENT_HEX};">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:12px;">
                      ${safeCta}
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#52526B;background-color:#F7F8FC;border:1px solid #E5E7EB;border-radius:10px;padding:12px 14px;">
                ${safeExpiry}
              </p>
              <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:#64748B;">
                Se o botão não abrir automaticamente, copie e cole o endereço abaixo no navegador:
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;font-family:'JetBrains Mono',ui-monospace,monospace;color:#1D4ED8;">
                ${safeUrl}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;background-color:#F7F8FC;border-top:1px solid #E5E7EB;">
              <p style="margin:0;font-size:12px;line-height:1.55;color:#64748B;">
                ${safeFooter}
              </p>
              <p style="margin:8px 0 0;font-size:12px;color:#64748B;">
                Gumô Vibe Tech · Suporte: <a href="mailto:suporte@gumovibetech.com.br" style="color:${ACCENT_HEX};text-decoration:none;">suporte@gumovibetech.com.br</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Monta e-mail transacional de Convite / Primeiro Acesso (validade 48h).
 */
export function buildInviteEmailTemplate({ name, companyName, actionUrl }) {
  const firstName = String(name || "").trim();
  const greeting = firstName ? `Olá, ${firstName}!` : "Olá!";
  const companySuffix = companyName ? ` na empresa ${companyName}` : "";

  const subject = `Seu acesso ao ${PRODUCT_NAME} está pronto`;
  const html = buildEmailLayout({
    eyebrow: "CONVITE · PRIMEIRO ACESSO",
    title: "Defina sua senha para começar",
    greeting,
    intro: `Você recebeu um convite exclusivo para acessar o ${PRODUCT_NAME}${companySuffix}. Clique no botão abaixo para criar sua senha pessoal e entrar no painel.`,
    ctaLabel: "Criar minha senha",
    actionUrl,
    expiryNote: "Este link é pessoal, de uso único e válido por 48 horas.",
    footerNote:
      "Acesso exclusivo para empresas convidadas pela Gumô Vibe Tech. Caso não reconheça este convite, desconsidere esta mensagem.",
  });

  const text = [
    `${PRODUCT_NAME} — Convite / Primeiro Acesso`,
    "",
    greeting,
    `Você recebeu um convite exclusivo para acessar o ${PRODUCT_NAME}${companySuffix}.`,
    `Crie sua senha acessando: ${actionUrl}`,
    "",
    "Este link é pessoal, de uso único e válido por 48 horas.",
    "Suporte: suporte@gumovibetech.com.br",
  ].join("\n");

  return { subject, html, text };
}

/**
 * Aviso de nova empresa liberada para um login que já existe (provisionamento pelo
 * Gumô Núcleo de um 2º CNPJ com o mesmo e-mail). Não cria senha: só leva ao login,
 * onde a nova empresa aparece no seletor de empresas.
 */
export function buildCompanyAccessEmailTemplate({ name, companyName, actionUrl }) {
  const firstName = String(name || "").trim();
  const greeting = firstName ? `Olá, ${firstName}!` : "Olá!";
  const company = String(companyName || "").trim() || "uma nova empresa";

  const subject = `Nova empresa liberada no ${PRODUCT_NAME}: ${company}`;
  const html = buildEmailLayout({
    eyebrow: "NOVA EMPRESA · MESMO LOGIN",
    title: `${company} já está na sua conta`,
    greeting,
    intro: `A empresa ${company} foi liberada no ${PRODUCT_NAME} para o seu login. Entre com o mesmo e-mail e senha de sempre e escolha a empresa no seletor do painel.`,
    ctaLabel: "Entrar no painel",
    actionUrl,
    expiryNote: "Você continua com acesso às empresas que já usava; nada foi alterado nelas.",
    footerNote:
      "Liberação feita pela Gumô Vibe Tech. Caso não reconheça esta empresa, responda para suporte@gumovibetech.com.br.",
  });

  const text = [
    `${PRODUCT_NAME} — Nova empresa liberada`,
    "",
    greeting,
    `A empresa ${company} foi liberada no ${PRODUCT_NAME} para o seu login.`,
    `Entre com o mesmo e-mail e senha: ${actionUrl}`,
    "",
    "Você continua com acesso às empresas que já usava; nada foi alterado nelas.",
    "Suporte: suporte@gumovibetech.com.br",
  ].join("\n");

  return { subject, html, text };
}

/**
 * Monta e-mail transacional de Recuperação de Senha (validade 1h).
 */
export function buildPasswordResetEmailTemplate({ name, actionUrl }) {
  const firstName = String(name || "").trim();
  const greeting = firstName ? `Olá, ${firstName}!` : "Olá!";

  const subject = `Redefinição de senha — ${PRODUCT_NAME}`;
  const html = buildEmailLayout({
    eyebrow: "SEGURANÇA · RECUPERAÇÃO DE SENHA",
    title: "Solicitação de nova senha",
    greeting,
    intro: `Recebemos um pedido para redefinir a senha da sua conta no ${PRODUCT_NAME}. Clique no botão abaixo para escolher uma nova senha segura.`,
    ctaLabel: "Redefinir minha senha",
    actionUrl,
    expiryNote: "Este link é de uso único e expira em 1 hora.",
    footerNote:
      "Se você não solicitou a redefinição de senha, nenhuma ação é necessária — sua senha atual permanece protegida.",
  });

  const text = [
    `${PRODUCT_NAME} — Redefinição de Senha`,
    "",
    greeting,
    `Recebemos um pedido para redefinir a senha da sua conta no ${PRODUCT_NAME}.`,
    `Redefina sua senha acessando: ${actionUrl}`,
    "",
    "Este link é de uso único e expira em 1 hora.",
    "Se você não fez esta solicitação, ignore este e-mail.",
    "Suporte: suporte@gumovibetech.com.br",
  ].join("\n");

  return { subject, html, text };
}

/**
 * Dispara e-mail transacional via Resend REST API (sem SDK pesado).
 * Trata ausência de RESEND_API_KEY de forma limpa sem derrubar o servidor.
 */
export async function sendResendEmail(
  { to, subject, html, text, from },
  { env = null, fetchImpl = globalThis.fetch } = {},
) {
  const config = await resolveResendConfig(env);
  if (!config.configured) {
    return {
      ok: false,
      skipped: true,
      reason: "resend_not_configured",
      error: "Serviço de e-mail (RESEND_API_KEY) não configurado neste ambiente.",
    };
  }

  const recipient = String(to || "").trim().toLowerCase();
  if (!recipient || !recipient.includes("@")) {
    return {
      ok: false,
      skipped: false,
      reason: "invalid_recipient",
      error: "Destinatário de e-mail inválido.",
    };
  }

  try {
    const response = await fetchImpl(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: from || config.from,
        to: [recipient],
        subject,
        html,
        text,
      }),
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return {
        ok: false,
        skipped: false,
        status: response.status,
        reason: "resend_api_error",
        error: data?.message || `Falha ao enviar e-mail via Resend (HTTP ${response.status}).`,
      };
    }

    return {
      ok: true,
      skipped: false,
      id: data?.id || null,
    };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      reason: "network_error",
      error: err?.message || "Erro de rede ao conectar à API do Resend.",
    };
  }
}

export async function sendInviteEmail({ to, name, companyName, actionUrl }, options = {}) {
  const template = buildInviteEmailTemplate({ name, companyName, actionUrl });
  return sendResendEmail({ to, ...template }, options);
}

export async function sendCompanyAccessEmail({ to, name, companyName, actionUrl }, options = {}) {
  const template = buildCompanyAccessEmailTemplate({ name, companyName, actionUrl });
  return sendResendEmail({ to, ...template }, options);
}

export async function sendPasswordResetEmail({ to, name, actionUrl }, options = {}) {
  const template = buildPasswordResetEmailTemplate({ name, actionUrl });
  return sendResendEmail({ to, ...template }, options);
}
