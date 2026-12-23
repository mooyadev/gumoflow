// Prévia do link (Open Graph) da vitrine e do orçamento: é o que o WhatsApp mostra ao
// colar o endereço. Quem recebe a conversa vê este texto sem abrir a página, então o
// orçamento não cita cliente, valor nem itens.
import { orderNumber } from "./format.js";

const PRODUCT_NAME = "Gumô Flow";
const DEFAULT_IMAGE = "/brand/icone-512.png?v=flow4";

function preview({ title, description, siteName, image, origin }) {
  const images = [{ url: `${origin}${image || DEFAULT_IMAGE}`, alt: siteName }];
  return {
    title,
    description,
    openGraph: { type: "website", locale: "pt_BR", siteName, title, description, images },
    twitter: { card: "summary", title, description, images },
  };
}

export function buildStorePreview({ company, origin }) {
  const name = String(company?.name || "").trim();
  return preview({
    title: name ? `${name} — Catálogo online` : "Catálogo online",
    description: "Veja os produtos e monte seu pedido direto pelo celular.",
    siteName: name || PRODUCT_NAME,
    image: company?.logoUrl,
    origin,
  });
}

export function buildOrderPreview({ order, token, origin }) {
  const name = String(order.company_name || "").trim() || PRODUCT_NAME;
  const isQuote = order.status === "orcamento";
  return preview({
    title: `${isQuote ? "Orçamento" : "Pedido"} nº ${orderNumber(order.number)} — ${name}`,
    description: isQuote
      ? "Abra para conferir os itens e aprovar o orçamento."
      : "Abra para conferir os itens e o andamento do pedido.",
    siteName: name,
    image: order.company_logo ? `/p/${token}/logo` : null,
    origin,
  });
}
