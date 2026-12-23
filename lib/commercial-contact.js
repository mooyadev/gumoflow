// Contato comercial da página de venda. O número vem da variável COMMERCIAL_WHATSAPP
// (secret do Worker); sem um número brasileiro válido, o botão usa o e-mail oficial.
import { normalizeBrazilPhone } from "./whatsapp.js";

const MESSAGE = "Olá! Quero conhecer o Gumô Flow para a minha empresa.";
const EMAIL = "suporte@gumovibetech.com.br";

export function resolveCommercialContact(env) {
  const phone = normalizeBrazilPhone(env?.COMMERCIAL_WHATSAPP);
  if (phone && /^55[1-9]\d{9,10}$/.test(phone)) {
    return {
      kind: "whatsapp",
      label: "Falar no WhatsApp",
      href: `https://wa.me/${phone}?text=${encodeURIComponent(MESSAGE)}`,
    };
  }
  return {
    kind: "email",
    label: "Falar por e-mail",
    href: `mailto:${EMAIL}?subject=${encodeURIComponent("Quero conhecer o Gumô Flow")}&body=${encodeURIComponent(MESSAGE)}`,
  };
}
