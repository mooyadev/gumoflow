// Célula de CSV segura (separador ";", aspas duplas escapadas) e protegida contra
// CSV/formula injection: texto que começa com =, +, -, @ (ou tab/CR, que o Excel
// também interpreta) recebe um apóstrofo na frente e é aberto como texto, nunca
// como fórmula. Ex.: um cliente chamado "=HYPERLINK(...)" não vira link executável.

const FORMULA_START = /^[=+\-@\t\r]/;

export function neutralizeCsvFormula(text) {
  const value = String(text ?? "");
  return FORMULA_START.test(value) ? `'${value}` : value;
}

export function csvCell(value) {
  if (value === null || value === undefined) return '""';
  // Números de verdade (quantidades, contagens) não são fórmula: ficam como estão.
  const text = typeof value === "number" ? String(value) : neutralizeCsvFormula(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function csvLine(values) {
  return values.map(csvCell).join(";");
}
