import { requireUser } from "@/lib/auth";

export const runtime = "nodejs";

const MODELS = {
  clientes: [
    ["Nome", "Telefone", "CPF/CNPJ", "Endereço"],
    ["Maria Souza", "(11) 99999-0000", "123.456.789-00", "Rua das Flores, 10 - São Paulo/SP"],
  ],
  produtos: [
    ["Código", "Produto", "Categoria", "Unidade", "Preço", "Estoque", "Estoque mínimo"],
    ["LT-300", "Lanterna LED 300 lm", "Lanternas", "un", "89,90", "12", "3"],
  ],
};

// Modelo vazio para a pessoa preencher e importar.
export async function GET(request) {
  await requireUser();

  const { searchParams } = new URL(request.url);
  const tipo = searchParams.get("tipo") === "produtos" ? "produtos" : "clientes";
  const csv = MODELS[tipo]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";"))
    .join("\r\n");

  return new Response(`\uFEFF${csv}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="modelo-${tipo}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
