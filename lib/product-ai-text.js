// Texto lido da embalagem pela IA (v1.16.0): funções puras, sem dependência de
// servidor — usadas pela rota (lib/product-ai.js) e pela tela (planSuggestions).

// Limites dos campos (iguais aos do formulário/servidor do catálogo).
export const FIELD_LIMITS = Object.freeze({ name: 120, descricao: 500, marca: 80, unit: 10, caracteristica: 80 });
export const MAX_CARACTERISTICAS = 6;

/** Unidades aceitas e sinônimos lidos em embalagens. */
const UNIT_ALIASES = new Map(
  Object.entries({
    un: ["un", "und", "unid", "unidade", "unidades", "pc", "pç", "peça", "peca", "peças", "pecas"],
    cx: ["cx", "caixa", "caixas"],
    pct: ["pct", "pacote", "pacotes", "pac"],
    kg: ["kg", "quilo", "quilos", "quilograma", "quilogramas"],
    g: ["g", "gr", "grama", "gramas"],
    l: ["l", "lt", "litro", "litros"],
    ml: ["ml", "mililitro", "mililitros"],
    m: ["m", "metro", "metros", "mt"],
    par: ["par", "pares"],
    kit: ["kit", "kits", "conjunto"],
    dz: ["dz", "duzia", "dúzia", "dúzias", "duzias"],
    rolo: ["rolo", "rolos", "rl"],
    fd: ["fd", "fardo", "fardos"],
  }).flatMap(([code, aliases]) => aliases.map((alias) => [alias, code])),
);

export function normalizeUnit(value) {
  const key = String(value ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!key) return "";
  return UNIT_ALIASES.get(key) ?? UNIT_ALIASES.get(key.replace(/\.$/, "")) ?? "";
}

/**
 * Texto da IA → texto limpo para um campo: tira Markdown (negrito, títulos, listas,
 * links, código), tags HTML e caracteres de controle; junta espaços; corta no limite.
 * O resultado vai só em `value` de inputs (nunca como HTML).
 */
export function sanitizeSuggestionText(value, maxLength = 500) {
  let text = String(value ?? "");
  text = text
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/```/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, "$1")
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_~`#]{2,}/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > maxLength) text = `${text.slice(0, maxLength - 1).trimEnd()}…`;
  return text;
}

/** Lê o JSON devolvido pela IA (aceita cercas ```json) ou null. */
export function parseAiJson(raw) {
  const text = String(raw ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}

/** JSON da IA → sugestões limpas `{ name, descricao, marca, unit, caracteristicas[], confianca }`. */
export function normalizeExtraction(raw) {
  const data = typeof raw === "string" ? parseAiJson(raw) : raw;
  if (!data || typeof data !== "object") return null;
  const list = Array.isArray(data.caracteristicas)
    ? data.caracteristicas
    : String(data.caracteristicas ?? "")
        .split(/\n|;/)
        .filter(Boolean);
  const seen = new Set();
  const caracteristicas = [];
  for (const item of list) {
    const clean = sanitizeSuggestionText(item, FIELD_LIMITS.caracteristica);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    caracteristicas.push(clean);
    if (caracteristicas.length >= MAX_CARACTERISTICAS) break;
  }
  const confianca = ["alta", "media", "baixa"].includes(data.confianca) ? data.confianca : "media";
  return {
    name: sanitizeSuggestionText(data.nome, FIELD_LIMITS.name),
    descricao: sanitizeSuggestionText(data.descricao, FIELD_LIMITS.descricao),
    marca: sanitizeSuggestionText(data.marca, FIELD_LIMITS.marca),
    unit: normalizeUnit(data.unidade),
    caracteristicas,
    confianca,
  };
}

export const SUGGESTION_FIELDS = Object.freeze([
  { field: "name", label: "Nome" },
  { field: "descricao", label: "Descrição" },
  { field: "marca", label: "Marca" },
  { field: "unit", label: "Unidade" },
  { field: "caracteristicas", label: "Características" },
]);

/**
 * Compara sugestões com o que já está no formulário:
 * - `fill`: campo vazio → pode ser preenchido direto (não apaga nada);
 * - `confirm`: campo já preenchido com outro valor → só troca se a pessoa confirmar;
 * - `same`: já igual → nada a fazer.
 * Sugestões vazias são ignoradas. A unidade "un" (padrão) conta como vazia.
 */
export function planSuggestions(current = {}, suggestions = {}) {
  const plan = [];
  for (const { field, label } of SUGGESTION_FIELDS) {
    const value =
      field === "caracteristicas"
        ? (Array.isArray(suggestions.caracteristicas) ? suggestions.caracteristicas : []).join("\n")
        : String(suggestions[field] ?? "");
    if (!value.trim()) continue;
    const now = String(current[field] ?? "").trim();
    const isEmpty = !now || (field === "unit" && now.toLowerCase() === "un");
    const same = now.replace(/\s+/g, " ").toLowerCase() === value.replace(/\s+/g, " ").trim().toLowerCase();
    plan.push({ field, label, value, current: now, action: same ? "same" : isEmpty ? "fill" : "confirm" });
  }
  return plan;
}
