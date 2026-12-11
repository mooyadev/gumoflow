// Lê uma planilha simples em texto. Aceita ";" , "," ou tab como separador.
// A primeira linha não vira dado: o cabeçalho é ignorado por quem chama.
export function parseCsv(input) {
  const text = String(input ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return [];

  const firstLine = text.split("\n")[0];
  const counts = [
    { sep: ";", n: (firstLine.match(/;/g) || []).length },
    { sep: ",", n: (firstLine.match(/,/g) || []).length },
    { sep: "\t", n: (firstLine.match(/\t/g) || []).length },
  ].sort((a, b) => b.n - a.n);
  const sep = counts[0].n > 0 ? counts[0].sep : ";";

  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === sep) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell);
  rows.push(row);

  return rows
    .map((cells) => cells.map((value) => value.trim()))
    .filter((cells) => cells.some((value) => value !== ""));
}

// Cabeçalhos aceitos em cada tipo de importação.
export const IMPORT_FIELDS = {
  clientes: ["nome", "telefone", "cpf/cnpj", "endereço"],
  produtos: [
    "código",
    "produto",
    "categoria",
    "unidade",
    "preço",
    "estoque",
    "estoque mínimo",
  ],
};
