/**
 * CNPJ — validação, máscara e mesclagem de dados (puro: usado no servidor e na tela).
 * Mesmo arquivo no Gumô Núcleo, no Gumô Flow e no Gumô Bid.
 */

/** Só os dígitos (máx. 14). */
export function cleanCnpj(value) {
  return String(value ?? "").replace(/\D/g, "").slice(0, 14);
}

/** Valida 14 dígitos + os 2 dígitos verificadores (módulo 11). Rejeita sequências repetidas. */
export function isValidCnpj(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false;
  const calc = (base) => {
    let weight = base.length - 7;
    let sum = 0;
    for (const char of base) {
      sum += Number(char) * weight;
      weight = weight === 2 ? 9 : weight - 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = calc(digits.slice(0, 12));
  const second = calc(digits.slice(0, 12) + first);
  return digits.endsWith(`${first}${second}`);
}

/** Máscara progressiva 00.000.000/0000-00 (aceita o texto parcial enquanto a pessoa digita). */
export function formatCnpj(value) {
  const d = cleanCnpj(value);
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/**
 * Campo de documento que aceita CPF ou CNPJ: só aplica a máscara de CNPJ quando
 * passam de 11 dígitos (CPF com 11 dígitos nunca dispara a busca).
 */
export function formatCpfOrCnpj(value) {
  const d = String(value ?? "").replace(/\D/g, "").slice(0, 14);
  if (d.length > 11) return formatCnpj(d);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** Só dispara a consulta com 14 dígitos e dígitos verificadores corretos. */
export function shouldLookupCnpj(value) {
  return cleanCnpj(value).length === 14 && isValidCnpj(value);
}

const SITUACOES = ["ATIVA", "BAIXADA", "INAPTA", "SUSPENSA", "NULA"];

/** Situação cadastral em maiúsculas sem acento ("Ativa" → "ATIVA"). */
export function normalizeSituacao(value) {
  const raw = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
  if (!raw) return "";
  const match = SITUACOES.find((s) => raw === s || raw.startsWith(s));
  return match || raw;
}

/** Tom do selo da situação: ok (ATIVA), warn (SUSPENSA/INAPTA), danger (BAIXADA/NULA). */
export function situacaoTone(value) {
  const s = normalizeSituacao(value);
  if (s === "ATIVA") return "ok";
  if (s === "SUSPENSA" || s === "INAPTA") return "warn";
  if (s === "BAIXADA" || s === "NULA") return "danger";
  return "neutral";
}

/** Rótulo pt-BR do selo ("ATIVA" → "Ativa"). */
export function situacaoLabel(value) {
  const s = normalizeSituacao(value);
  if (!s) return "Situação não informada";
  return s.charAt(0) + s.slice(1).toLowerCase();
}

/** Endereço em uma linha: "Av. Paulista, 1000, Sala 1 - Bela Vista, São Paulo/SP, 01311-000". */
export function formatCnpjAddress(data) {
  if (!data) return "";
  const street = [data.logradouro, data.numero, data.complemento].filter(Boolean).join(", ");
  const district = data.bairro ? ` - ${data.bairro}` : "";
  const city = data.cidade ? `${data.cidade}${data.uf ? `/${data.uf}` : ""}` : data.uf || "";
  return [`${street}${district}`.trim(), city, data.cep].filter(Boolean).join(", ");
}

/**
 * Mescla os dados da Receita no formulário sem sobrescrever o que a pessoa digitou.
 * `fields` = { campoDoFormulario: valorSugerido }. Retorna:
 * - fills: campos vazios que podem ser preenchidos direto;
 * - conflicts: campos já preenchidos com valor diferente (só mudam se a pessoa pedir).
 */
export function planCnpjAutofill(current = {}, fields = {}) {
  const fills = {};
  const conflicts = {};
  for (const [name, suggested] of Object.entries(fields)) {
    const next = String(suggested ?? "").trim();
    if (!next) continue;
    const now = String(current[name] ?? "").trim();
    if (!now) fills[name] = next;
    else if (now.toLowerCase() !== next.toLowerCase()) conflicts[name] = next;
  }
  return { fills, conflicts };
}
