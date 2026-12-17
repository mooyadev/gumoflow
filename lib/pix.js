// Gerador de Pix BR Code (EMVCo / padrão Banco Central do Brasil) em JS puro.
// Zero dependências nativas — compatível com Cloudflare Workers, Node.js e browser.

import { encodeQrMatrix, generateQrSvg, qrMatrixToSvg, qrMatrixToSvgParts } from "./qr.js";

export { encodeQrMatrix, generateQrSvg, qrMatrixToSvg, qrMatrixToSvgParts };

function tlv(id, value) {
  const str = String(value);
  const len = String(str.length).padStart(2, "0");
  return `${id}${len}${str}`;
}

/**
 * Remove acentos, normaliza espaços e limita ao tamanho máximo exigido pelo BCB.
 */
export function normalizePixText(value, maxLength, fallback = "") {
  const cleaned = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 .\-/&]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
  return cleaned || fallback;
}

/**
 * Normaliza o TXID conforme manual do Pix estático (1..25 alfanuméricos ou "***").
 */
export function normalizePixTxid(txid) {
  const cleaned = String(txid ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 25);
  return cleaned || "***";
}

/**
 * Calcula CRC16-CCITT (FALSE): polinômio 0x1021, inicial 0xFFFF, saída hex 4 chars maiúsculos.
 */
export function crc16ccitt(payload) {
  const bytes = new TextEncoder().encode(String(payload ?? ""));
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export const PIX_KEY_TYPES = [
  { value: "celular", label: "Celular" },
  { value: "cpf", label: "CPF" },
  { value: "cnpj", label: "CNPJ" },
  { value: "email", label: "E-mail" },
  { value: "aleatoria", label: "Chave aleatória" },
];

const PIX_KEY_TYPE_SET = new Set(PIX_KEY_TYPES.map((t) => t.value));

/**
 * Infere automaticamente o tipo de chave Pix a partir de uma chave já salva.
 */
export function inferPixKeyType(rawKey) {
  const raw = String(rawKey ?? "").trim();
  if (!raw) return "celular";

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return "aleatoria";
  }
  if (raw.includes("@")) {
    return "email";
  }
  if (raw.startsWith("+") || /[()]/.test(raw)) {
    return "celular";
  }

  const digits = raw.replace(/\D/g, "");
  if (/^[\d./\-\s]+$/.test(raw)) {
    if (digits.length === 14) return "cnpj";
    if (digits.length === 11) return "cpf";
    if (digits.length === 13 && digits.startsWith("55")) return "celular";
    if (digits.length === 10) return "celular";
  }

  return "aleatoria";
}

/**
 * Normaliza a chave Pix para o padrão DICT do Banco Central conforme o tipo escolhido:
 * - celular: remove máscara/espaços e garante prefixo "+55" (evita confusão com CPF de 11 dígitos)
 * - cpf / cnpj: apenas dígitos puros (11 ou 14)
 * - email: trim + minúsculas
 * - aleatoria: trim preservando o UUID
 */
export function normalizePixKey(rawKey, keyType) {
  const raw = String(rawKey ?? "").trim();
  if (!raw) return "";

  const type = PIX_KEY_TYPE_SET.has(keyType) ? keyType : inferPixKeyType(raw);

  if (type === "celular") {
    const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
    if (!digits) return "";
    const withCountry =
      digits.startsWith("55") && digits.length >= 12 ? digits : `55${digits}`;
    return `+${withCountry}`.slice(0, 15);
  }

  if (type === "cpf") {
    return raw.replace(/\D/g, "").slice(0, 11);
  }

  if (type === "cnpj") {
    return raw.replace(/\D/g, "").slice(0, 14);
  }

  if (type === "email") {
    return raw.toLowerCase().slice(0, 77);
  }

  return raw.slice(0, 77);
}

/**
 * Gera a string Pix Copia e Cola (BR Code EMVCo) com CRC16-CCITT válido.
 *
 * @param {object} params
 * @param {string} params.key - Chave Pix (CPF, CNPJ, e-mail, telefone +55... ou aleatória)
 * @param {string} [params.keyType] - Tipo da chave Pix (celular, cpf, cnpj, email, aleatoria)
 * @param {string} params.name - Nome do recebedor (normalizado, máx. 25 chars sem acentos)
 * @param {string} params.city - Cidade do recebedor (normalizada, máx. 15 chars sem acentos)
 * @param {number} [params.amountCents] - Valor em centavos (opcional; omitido se <= 0)
 * @param {string} [params.txid] - Identificador do pedido (ex.: "PED0001"; padrão "***")
 * @param {string} [params.description] - Descrição opcional (cortada para respeitar limite do campo 26)
 * @returns {string}
 */
export function generatePixPayload({
  key,
  keyType,
  name,
  city,
  amountCents = 0,
  txid = "***",
  description = "",
}) {
  const cleanKey = keyType
    ? normalizePixKey(key, keyType).slice(0, 77)
    : String(key ?? "").trim().slice(0, 77);
  if (!cleanKey) {
    throw new Error("Chave Pix obrigatória.");
  }

  const merchantName = normalizePixText(name, 25, "LOJA");
  const merchantCity = normalizePixText(city, 15, "BRASIL");
  const cleanTxid = normalizePixTxid(txid);

  // Campo 26: Merchant Account Information (máx. 99 chars no total).
  const guiField = tlv("00", "br.gov.bcb.pix");
  const keyField = tlv("01", cleanKey);
  let merchantAccount = guiField + keyField;

  const descMax = 99 - merchantAccount.length - 4;
  if (description && descMax > 0) {
    const cleanDesc = normalizePixText(description, descMax);
    if (cleanDesc) {
      merchantAccount += tlv("02", cleanDesc);
    }
  }

  const parts = [
    tlv("00", "01"),
    tlv("26", merchantAccount),
    tlv("52", "0000"),
    tlv("53", "986"),
  ];

  const cents = Math.round(Number(amountCents || 0));
  if (Number.isFinite(cents) && cents > 0) {
    parts.push(tlv("54", (cents / 100).toFixed(2)));
  }

  parts.push(
    tlv("58", "BR"),
    tlv("59", merchantName),
    tlv("60", merchantCity),
    tlv("62", tlv("05", cleanTxid)),
  );

  const withoutCrc = `${parts.join("")}6304`;
  return `${withoutCrc}${crc16ccitt(withoutCrc)}`;
}

/**
 * Gera payload Pix + matriz de módulos (para pdf-lib) + SVG (para web).
 */
export function generatePixQr(params, svgOptions = {}) {
  const payload = generatePixPayload(params);
  const matrix = encodeQrMatrix(payload);
  const svgParts = qrMatrixToSvgParts(matrix, svgOptions);
  const svg = qrMatrixToSvg(matrix, svgOptions);
  return { payload, matrix, svg, svgParts };
}

/**
 * Regra centralizada de exibição de Pix em PDF e página pública.
 */
export function shouldShowPixForOrder(company, orderStatus) {
  if (!company) return false;
  if (Number(company.pix_enabled) !== 1) return false;
  if (!String(company.pix_key ?? "").trim()) return false;
  if (orderStatus === "cancelado") return false;
  if (orderStatus === "orcamento" && Number(company.pix_on_quote) !== 1) return false;
  return true;
}
