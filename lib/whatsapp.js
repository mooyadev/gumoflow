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
