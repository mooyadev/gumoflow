function formatBRLDeterministic(cents) {
  const value = (Number(cents || 0) / 100).toFixed(2);
  const [intPart, decPart] = value.split(".");
  return `R$ ${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${decPart}`;
}

export function normalizeBrazilPhone(phone) {
  const digits = String(phone || "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");
  if (digits.length < 10) return null;
  if (digits.startsWith("55") && digits.length >= 12) return digits;
  return `55${digits}`;
}

export function buildPublicOrderUrl({ shareToken, origin = "" }) {
  const token = String(shareToken ?? "").trim();
  if (!token) return "";
  const cleanOrigin = String(origin ?? "").replace(/\/+$/, "");
  return `${cleanOrigin}/p/${token}`;
}

export function buildOrderWhatsAppUrl({
  clientName,
  clientPhone,
  numberFormatted,
  status,
  totalCents,
  shareToken = "",
  origin = "",
  shareUrl = "",
}) {
  const docLabel = status === "orcamento" ? "orçamento" : "pedido";
  const name = String(clientName || "").trim();
  const greeting = name ? `Olá, ${name}!` : "Olá!";
  const totalText = formatBRLDeterministic(totalCents);
  const publicUrl = shareToken
    ? buildPublicOrderUrl({ shareToken, origin })
    : String(shareUrl || "").trim();
  const linkPart = publicUrl ? ` Acesse: ${publicUrl}` : "";
  const text = `${greeting} Segue o ${docLabel} nº ${numberFormatted} — Total: ${totalText}.${linkPart}`;

  const phone = normalizeBrazilPhone(clientPhone);
  const base = phone ? `https://wa.me/${phone}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(text)}`;
}

/**
 * "Reativar no WhatsApp" (radar de inativos): mensagem cordial, sem citar preços.
 * "" quando o cliente não tem um telefone válido.
 */
export function buildReactivationWhatsAppUrl({ clientName, clientPhone, companyName }) {
  const phone = normalizeBrazilPhone(clientPhone);
  if (!phone) return "";
  const name = String(clientName || "").trim();
  const company = String(companyName || "").trim();
  const text =
    `Olá${name ? `, ${name}` : ""}! Tudo bem? Aqui é a equipe ${company ? `da ${company}` : "de vendas"}. ` +
    "Faz um tempinho que a gente não se fala e queria saber se está precisando de algo. " +
    "Se quiser, preparo um orçamento atualizado para você.";
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

// Mensagens do cliente para a empresa na página pública (sem o link, que carrega o token).
function buildCompanyWhatsAppUrl(companyWhatsapp, text) {
  const phone = normalizeBrazilPhone(companyWhatsapp);
  return phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : "";
}

/** "Pedir ajuste no WhatsApp"; "" quando a empresa não cadastrou o número. */
export function buildQuoteAdjustWhatsAppUrl({ companyWhatsapp, numberFormatted }) {
  return buildCompanyWhatsAppUrl(
    companyWhatsapp,
    `Olá! Recebi o orçamento nº ${numberFormatted} e gostaria de pedir um ajuste: `,
  );
}

/** Aviso opcional depois de aprovar; "" quando a empresa não cadastrou o número. */
export function buildQuoteApprovedWhatsAppUrl({ companyWhatsapp, numberFormatted, approvedBy = "" }) {
  const signature = approvedBy ? ` — ${approvedBy}` : "";
  return buildCompanyWhatsAppUrl(companyWhatsapp, `Olá! Aprovei o orçamento nº ${numberFormatted}${signature}.`);
}

/** Conversa com a loja (vitrine pública); "" quando ela não cadastrou o número. */
export function buildStoreWhatsAppUrl(companyWhatsapp, text = "") {
  const phone = normalizeBrazilPhone(companyWhatsapp);
  if (!phone) return "";
  return `https://wa.me/${phone}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/** Máscara "(65) 99999-0000" enquanto digita. O +55 do preenchimento automático sai. */
export function maskBrazilPhone(value) {
  let digits = String(value ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length > 11 && digits.startsWith("55")) digits = digits.slice(2);
  digits = digits.slice(0, 11);
  if (digits.length <= 2) return digits;
  const ddd = `(${digits.slice(0, 2)}) `;
  const number = digits.slice(2);
  if (number.length <= 4) return ddd + number;
  const split = number.length === 9 ? 5 : 4;
  return `${ddd}${number.slice(0, split)}-${number.slice(split)}`;
}
