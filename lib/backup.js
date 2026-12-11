import { formatDate } from "./format";
import { statusLabel } from "./status";

// Texto seguro para uma célula de CSV com ";" como separador.
function cell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function money(cents) {
  return (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
}

function line(values) {
  return values.map(cell).join(";");
}

// Nome do arquivo sem acento, sem espaço e sem caractere proibido.
export function backupFileName(companyName) {
  const slug = String(companyName || "empresa")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const today = new Date().toISOString().slice(0, 10);
  return `gumo-flow-${slug || "empresa"}-${today}.csv`;
}

// Uma planilha só, com quatro blocos: clientes, catálogo, pedidos e itens dos pedidos.
export function buildBackupCsv({ company, clients, products, orders, items }) {
  const rows = [
    line(["Backup Gumô Flow", company.name || "Sem nome", formatDate(new Date().toISOString())]),
    [],
    line(["CLIENTES"]),
    line(["Nome", "Telefone", "CPF/CNPJ", "Endereço", "Situação", "Cadastrado em"]),
    ...clients.map((client) =>
      line([
        client.name,
        client.phone,
        client.document,
        client.address,
        client.active ? "Ativo" : "Desativado",
        formatDate(client.created_at),
      ]),
    ),
    [],
    line(["CATÁLOGO"]),
    line(["Código", "Produto", "Categoria", "Unidade", "Preço", "Estoque", "Estoque mínimo", "Situação"]),
    ...products.map((product) =>
      line([
        product.code,
        product.name,
        product.category,
        product.unit,
        money(product.price_cents),
        product.stock,
        product.min_stock,
        product.active ? "Ativo" : "Desativado",
      ]),
    ),
    [],
    line(["PEDIDOS"]),
    line(["Número", "Data", "Cliente", "Situação", "Total"]),
    ...orders.map((order) =>
      line([
        order.number,
        formatDate(order.created_at),
        order.client_name,
        statusLabel(order.status),
        money(order.total_cents),
      ]),
    ),
    [],
    line(["ITENS DOS PEDIDOS"]),
    line(["Número do pedido", "Produto", "Quantidade", "Unidade", "Preço unitário", "Total"]),
    ...items.map((item) =>
      line([
        item.number,
        item.description,
        item.quantity,
        item.unit,
        money(item.unit_price_cents),
        money(item.unit_price_cents * item.quantity),
      ]),
    ),
  ];

  // BOM no começo: o Excel abre os acentos certos.
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
