// Backup JSON completo de uma empresa e restauração na mesma empresa (ADR-029).
//
// Regras:
//   - o arquivo é entrada não confiável: só passam as colunas de FIELDS, já validadas;
//   - nenhum id do arquivo é gravado. Produtos casam por id ou código, clientes por id
//     ou pelos dados, pedidos por número, sempre com `company_id` da empresa ativa;
//   - tudo vai em um único `db.batch` (transação do D1) e pode ser repetido;
//   - nada é apagado por ser mais novo que o backup.

import { can } from "./permissions.js";
import { SOLD_STATUSES } from "./status.js";
import { loadCompanyAccess } from "./team.js";
import { normalizeThemeAccent, normalizeThemeMode } from "./themes.js";

export const BACKUP_FORMAT = "gumo-flow-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_MAX_BYTES = 15_000_000;

const MAX_ROWS = 50_000;
const MAX_TEXT = 20_000;
const MAX_LOGO_BASE64 = 2_700_000; // 2 MB, o mesmo limite do envio da logo
const LOGO_TYPES = ["image/jpeg", "image/png"];
const CHUNK_BYTES = 500_000; // o D1 aceita até 2 MB por parâmetro
const ORDER_STATUSES = ["orcamento", "cancelado", ...SOLD_STATUSES];
const DATE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?$/;

const text = (v) => typeof v === "string" && v.length <= MAX_TEXT;
const int = (min, max = 1e12) => (v) => Number.isSafeInteger(v) && v >= min && v <= max;
const pct = (v) => typeof v === "number" && v >= 0 && v <= 100;
const date = (v) => typeof v === "string" && DATE.test(v);
const oneOf = (list) => (v) => list.includes(v);
const opt = (check) => (v) => v === null || check(v);
const id = int(1, Number.MAX_SAFE_INTEGER);
const flag = oneOf([0, 1]);
const money = int(0);

const FIELDS = {
  products: {
    id, code: text, name: text, category: text, unit: text, price_cents: money, cost_cents: money,
    stock: int(-1e9, 1e9), min_stock: int(-1e9, 1e9), active: flag, sku: opt(text), marca: opt(text), ncm: opt(text),
    min_qty: int(0), pack_multiple: int(0), descricao: opt(text), caracteristicas: opt(text),
  },
  priceTiers: { product_id: id, min_qty: int(2), unit_price_cents: money },
  clients: {
    id, name: text, phone: opt(text), document: opt(text), address: opt(text), active: flag, created_at: date,
    default_discount_pct: opt(pct), inscricao_estadual: opt(text), ponto_referencia: opt(text), last_contacted_at: opt(date),
  },
  clientPrices: {
    client_id: id, product_id: id, pricing_mode: oneOf(["fixed", "discount_pct"]), fixed_price_cents: opt(money), discount_pct: opt(pct),
  },
  orders: {
    id, number: int(1), client_id: id, status: oneOf(ORDER_STATUSES), total_cents: money, created_at: date, updated_at: date,
    valid_until: opt(date), frete_cents: money, servicos_cents: money, observacoes: opt(text), payment_terms: opt(text),
    vendedor_nome: opt(text), comissao_pct: opt(pct), origin: opt(text), client_approved_at: opt(date),
    client_approved_by: opt(text), client_approved_note: opt(text),
  },
  orderItems: {
    order_id: id, product_id: opt(id), description: text, unit: opt(text), quantity: int(0), unit_price_cents: money,
    price_source: opt(text), list_price_cents: opt(money), discount_pct: opt(pct),
  },
  installments: {
    order_id: id, numero_parcela: int(1), valor_cents: money, vencimento: date,
    status: oneOf(["pendente", "pago", "atrasado"]), paid_at: opt(date), created_at: date,
  },
  stockMovements: { order_id: id, product_id: id, delta: int(-1e9, 1e9), reason: text, created_at: date },
};

const COMPANY_FIELDS = {
  id, name: text, whatsapp: opt(text), pix_enabled: flag, pix_key: opt(text), pix_name: opt(text), pix_city: opt(text),
  pix_on_quote: flag, theme_mode: text, theme_accent: text, catalogo_exibir_preco: flag, catalogo_ocultar_sem_estoque: flag,
};
const SETTINGS = [
  ["Nome da empresa", ["name"]],
  ["WhatsApp", ["whatsapp"]],
  ["Pix", ["pix_enabled", "pix_key", "pix_name", "pix_city", "pix_on_quote"]],
  ["Tema", ["theme_mode", "theme_accent"]],
  ["Preço e estoque no catálogo online", ["catalogo_exibir_preco", "catalogo_ocultar_sem_estoque"]],
];

const LISTS = {
  products: "produtos", priceTiers: "faixas de atacado", clients: "clientes", clientPrices: "preços por cliente",
  orders: "pedidos", orderItems: "itens dos pedidos", installments: "parcelas", stockMovements: "movimentações de estoque",
};

const cols = (spec, alias) => Object.keys(spec).map((c) => `${alias}.${c}`).join(", ");

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

const asBytes = (blob) => (blob instanceof Uint8Array ? blob : new Uint8Array(blob ?? []));

/** Todos os dados da empresa, lidos de uma vez. Sem senha, sessão, link público ou tópico do ntfy. */
export async function exportCompanyBackup(db, companyId, { now = new Date() } = {}) {
  const F = FIELDS;
  const queries = {
    company: `SELECT ${cols(COMPANY_FIELDS, "c")}, c.cnpj, c.mime, c.logo FROM companies c WHERE c.id = ?1`,
    products: `SELECT ${cols(F.products, "p")} FROM products p WHERE p.company_id = ?1 ORDER BY p.id`,
    priceTiers: `SELECT ${cols(F.priceTiers, "f").replace("f.product_id", "f.produto_id AS product_id")}
                   FROM produto_faixas_preco f JOIN products p ON p.id = f.produto_id AND p.company_id = ?1
                  WHERE f.company_id = ?1 ORDER BY f.produto_id, f.min_qty`,
    clients: `SELECT ${cols(F.clients, "c")} FROM clients c WHERE c.company_id = ?1 ORDER BY c.id`,
    clientPrices: `SELECT r.cliente_id AS client_id, r.produto_id AS product_id, r.pricing_mode, r.fixed_price_cents, r.discount_pct
                     FROM cliente_produto_precos r
                     JOIN clients c ON c.id = r.cliente_id AND c.company_id = ?1
                     JOIN products p ON p.id = r.produto_id AND p.company_id = ?1
                    WHERE r.company_id = ?1 ORDER BY r.cliente_id, r.produto_id`,
    orders: `SELECT ${cols(F.orders, "o")} FROM orders o WHERE o.company_id = ?1 ORDER BY o.number`,
    orderItems: `SELECT ${cols(F.orderItems, "i").replace("i.product_id", "p.id AS product_id")}
                   FROM order_items i JOIN orders o ON o.id = i.order_id
                   LEFT JOIN products p ON p.id = i.product_id AND p.company_id = ?1
                  WHERE o.company_id = ?1 ORDER BY o.number, i.id`,
    installments: `SELECT ${cols(F.installments, "r").replace("r.order_id", "r.pedido_id AS order_id")}
                     FROM pedido_parcelas r JOIN orders o ON o.id = r.pedido_id AND o.company_id = ?1
                    WHERE r.company_id = ?1 ORDER BY o.number, r.numero_parcela`,
    stockMovements: `SELECT ${cols(F.stockMovements, "m")}
                       FROM stock_movements m JOIN orders o ON o.id = m.order_id AND o.company_id = ?1
                       JOIN products p ON p.id = m.product_id AND p.company_id = ?1
                      ORDER BY o.number, m.id`,
  };
  const keys = Object.keys(queries);
  const results = await db.batch(keys.map((key) => db.prepare(queries[key]).bind(companyId)));
  const data = Object.fromEntries(keys.map((key, i) => [key, results[i].results ?? []]));
  const { mime, logo, ...company } = data.company[0];
  const bytes = asBytes(logo);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    ...data,
    company: { ...company, logo: bytes.length && LOGO_TYPES.includes(mime) ? { mime, base64: toBase64(bytes) } : null },
  };
}

const fail = (error) => ({ ok: false, error });

function pick(row, spec, label) {
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`O arquivo tem um registro inválido em ${label}.`);
  const out = {};
  for (const [key, check] of Object.entries(spec)) {
    const value = row[key] ?? null;
    if (!check(value)) throw new Error(`O arquivo tem um valor inválido em ${label} (${key}).`);
    out[key] = value;
  }
  return out;
}

/** Confere o arquivo inteiro antes de olhar o banco. → { ok: true, data } | { ok: false, error } */
export function parseBackup(raw) {
  if (new TextEncoder().encode(raw).byteLength > BACKUP_MAX_BYTES) return fail("Arquivo muito grande. O limite é 15 MB.");
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return fail("Este arquivo não é um backup do Gumô Flow ou está incompleto.");
  }
  if (input?.format !== BACKUP_FORMAT) return fail("Este arquivo não é um backup completo (.json) do Gumô Flow.");
  if (input.version !== BACKUP_VERSION) return fail("Este backup foi feito em outra versão do Gumô Flow. Fale com o suporte.");

  try {
    const data = { exportedAt: date(input.exportedAt) ? input.exportedAt : null };
    data.company = pick(input.company, COMPANY_FIELDS, "configurações");
    data.company.theme_mode = normalizeThemeMode(data.company.theme_mode);
    data.company.theme_accent = normalizeThemeAccent(data.company.theme_accent);
    const logo = input.company.logo ?? null;
    if (logo && !(LOGO_TYPES.includes(logo.mime) && typeof logo.base64 === "string" && logo.base64.length <= MAX_LOGO_BASE64 && /^[A-Za-z0-9+/]+={0,2}$/.test(logo.base64) && logo.base64.length % 4 === 0)) {
      throw new Error("A logo do arquivo é inválida.");
    }
    data.company.logo = logo && { mime: logo.mime, base64: logo.base64 };

    for (const [key, label] of Object.entries(LISTS)) {
      if (!Array.isArray(input[key])) throw new Error(`Faltam ${label} no arquivo.`);
      if (input[key].length > MAX_ROWS) throw new Error(`O arquivo tem ${label} demais.`);
      data[key] = input[key].map((row) => pick(row, FIELDS[key], label));
    }

    const unique = (key, by) => {
      const seen = new Set(data[key].map(by));
      if (seen.size !== data[key].length) throw new Error(`O arquivo tem ${LISTS[key]} repetidos.`);
      return seen;
    };
    const ids = Object.fromEntries(["products", "clients", "orders"].map((key) => [key, unique(key, (r) => r.id)]));
    unique("products", (r) => r.code);
    unique("orders", (r) => r.number);
    unique("priceTiers", (r) => `${r.product_id}:${r.min_qty}`);
    unique("clientPrices", (r) => `${r.client_id}:${r.product_id}`);
    unique("installments", (r) => `${r.order_id}:${r.numero_parcela}`);
    for (const key of Object.keys(LISTS)) {
      for (const row of data[key]) {
        const broken =
          (row.product_id && !ids.products.has(row.product_id)) ||
          (row.client_id && !ids.clients.has(row.client_id)) ||
          (row.order_id && !ids.orders.has(row.order_id));
        if (broken) throw new Error(`O arquivo tem ${LISTS[key]} sem o registro de origem.`);
      }
    }
    return { ok: true, data };
  } catch (error) {
    return fail(error.message);
  }
}

const clientKey = (c) => JSON.stringify([c.name, c.phone ?? null, c.document ?? null, c.created_at]);

/** Compara o arquivo com a empresa e decide o que cada registro atualiza. Só lê. */
async function planRestore(db, companyId, data) {
  const read = (sql) => db.prepare(sql).bind(companyId);
  const [companies, products, clients, orders, paid] = (
    await db.batch([
      read(`SELECT ${cols(COMPANY_FIELDS, "c")}, c.mime, c.logo FROM companies c WHERE c.id = ?`),
      read("SELECT id, code FROM products WHERE company_id = ? ORDER BY id"),
      read("SELECT id, name, phone, document, created_at FROM clients WHERE company_id = ? ORDER BY id"),
      read("SELECT id, number, status, created_at FROM orders WHERE company_id = ? ORDER BY id"),
      read(`SELECT o.number, r.numero_parcela AS parcela FROM pedido_parcelas r JOIN orders o ON o.id = r.pedido_id
             WHERE o.company_id = ? AND r.status = 'pago'`),
    ])
  ).map((r) => r.results ?? []);

  // Produtos: pelo id nesta empresa; sem ele, pelo código.
  const byId = new Map(products.map((p) => [p.id, p]));
  const byCode = new Map(products.map((p) => [p.code, p]));
  const productTarget = new Map();
  const taken = new Set();
  for (const p of data.products) if (byId.has(p.id)) taken.add(p.id), productTarget.set(p.id, p.id);
  for (const p of data.products) {
    const holder = byCode.get(p.code);
    if (productTarget.has(p.id)) {
      if (holder && !taken.has(holder.id)) return { conflict: `O código ${p.code} hoje é de outro produto. Mude o código dele e tente de novo.` };
    } else if (holder) {
      if (taken.has(holder.id)) return { conflict: `O código ${p.code} hoje é de outro produto. Mude o código dele e tente de novo.` };
      taken.add(holder.id);
      productTarget.set(p.id, holder.id);
    }
  }

  // Clientes: pelo id nesta empresa; sem ele, pelos mesmos dados de cadastro.
  const clientIds = new Set(clients.map((c) => c.id));
  const byClientKey = new Map();
  for (const c of clients) if (!byClientKey.has(clientKey(c))) byClientKey.set(clientKey(c), c.id);
  const clientTarget = new Map();
  for (const c of data.clients) {
    const target = clientIds.has(c.id) ? c.id : byClientKey.get(clientKey(c));
    if (target) clientTarget.set(c.id, target);
  }

  // Pedidos: pelo número, que é único na empresa e não muda.
  const byNumber = new Map(orders.map((o) => [o.number, o]));
  let statusChanges = 0;
  for (const o of data.orders) {
    const current = byNumber.get(o.number);
    if (!current) continue;
    if (current.created_at !== o.created_at) return { conflict: `O pedido ${o.number} do arquivo não é o mesmo pedido ${o.number} desta empresa.` };
    if (current.status !== o.status) statusChanges += 1;
  }
  const numberOf = new Map(data.orders.map((o) => [o.id, o.number]));
  const parcels = new Map(data.installments.map((r) => [`${numberOf.get(r.order_id)}:${r.numero_parcela}`, r.status]));
  const inFile = new Set(data.orders.map((o) => o.number));
  const paymentsUndone = paid.filter((r) => inFile.has(r.number) && parcels.get(`${r.number}:${r.parcela}`) !== "pago").length;

  const company = companies[0];
  const settings = SETTINGS.filter(([, keys]) => keys.some((k) => (company[k] ?? null) !== data.company[k])).map(([label]) => label);
  const logo = asBytes(company.logo);
  if ((logo.length ? toBase64(logo) : "") !== (data.company.logo?.base64 ?? "")) settings.push("Logo");

  const count = (total, updated, existing, create = total - updated) => ({ total, create, update: updated, keep: existing });
  const newClients = new Set(data.clients.filter((c) => !clientTarget.has(c.id)).map(clientKey)).size;
  const updatedOrders = data.orders.filter((o) => byNumber.has(o.number)).length;
  return {
    productTarget,
    clientTarget,
    summary: {
      exportedAt: data.exportedAt,
      companyName: data.company.name,
      products: count(data.products.length, productTarget.size, products.length - productTarget.size),
      clients: count(data.clients.length, clientTarget.size, clients.length - new Set(clientTarget.values()).size, newClients),
      orders: count(data.orders.length, updatedOrders, orders.length - updatedOrders),
      priceTiers: data.priceTiers.length,
      clientPrices: data.clientPrices.length,
      installments: data.installments.length,
      statusChanges,
      paymentsUndone,
      settings,
      pixKey: settings.includes("Pix") ? data.company.pix_key : null,
    },
  };
}

function chunks(list) {
  const encoder = new TextEncoder();
  const out = [];
  let current = [];
  let size = 0;
  for (const row of list) {
    const json = JSON.stringify(row);
    const bytes = encoder.encode(json).byteLength + 1;
    if (current.length && size + bytes > CHUNK_BYTES) {
      out.push(`[${current.join(",")}]`);
      current = [];
      size = 0;
    }
    current.push(json);
    size += bytes;
  }
  if (current.length) out.push(`[${current.join(",")}]`);
  return out;
}

const J = (key) => `json_extract(j.value, '$.${key}')`;

/** Instruções da restauração. ?1 = empresa ativa, ?2 = linhas em JSON, ?3 = quem restaurou. */
function restoreStatements(db, { companyId, userId, data, plan }) {
  const statements = [];
  const add = (sql, rows, withUser = false) => {
    for (const json of chunks(rows)) statements.push(db.prepare(sql).bind(companyId, json, ...(withUser ? [userId] : [])));
  };
  const without = (spec, ...skip) => Object.keys(spec).filter((c) => !skip.includes(c));
  const set = (columns) => columns.map((c) => `${c} = ${J(c)}`).join(", ");
  const code = new Map(data.products.map((p) => [p.id, p.code]));
  const number = new Map(data.orders.map((o) => [o.id, o.number]));
  const client = new Map(data.clients.map((c) => [c.id, { ct: plan.clientTarget.get(c.id) ?? null, cn: c.name, cp: c.phone, cd: c.document, ca: c.created_at }]));
  const CLIENT_ID = `COALESCE(
    (SELECT c.id FROM clients c WHERE c.id = ${J("ct")} AND c.company_id = ?1),
    (SELECT c.id FROM clients c WHERE c.company_id = ?1 AND c.name = ${J("cn")} AND c.phone IS ${J("cp")}
        AND c.document IS ${J("cd")} AND c.created_at = ${J("ca")} ORDER BY c.id LIMIT 1))`;
  const ORDER = `JOIN orders o ON o.company_id = ?1 AND o.number = ${J("o")}`;
  const PRODUCT = `JOIN products p ON p.company_id = ?1 AND p.code = ${J("p")}`;
  const child = ({ order_id, product_id, client_id, ...row }) => ({
    ...row,
    ...(order_id && { o: number.get(order_id) }),
    ...(product_id && { p: code.get(product_id) }),
    ...(client_id && client.get(client_id)),
  });

  // Produtos. O código provisório evita colisão quando dois produtos trocaram de código.
  const target = (p) => plan.productTarget.get(p.id);
  const oldProducts = data.products.filter(target).map((p) => ({ ...p, t: target(p) }));
  const newProducts = data.products.filter((p) => !target(p));
  const productCols = without(FIELDS.products, "id", "stock");
  add(
    `UPDATE products SET code = '#restauracao-' || products.id FROM json_each(?2) j
      WHERE products.company_id = ?1 AND products.id = ${J("t")} AND products.code <> ${J("code")}`,
    oldProducts.map(({ t, code: c }) => ({ t, code: c })),
  );
  add(
    `UPDATE products SET ${set(productCols)}, updated_at = datetime('now') FROM json_each(?2) j
      WHERE products.company_id = ?1 AND products.id = ${J("t")}`,
    oldProducts,
  );
  add(
    `INSERT INTO products (company_id, stock, updated_at, ${productCols.join(", ")})
     SELECT ?1, 0, datetime('now'), ${productCols.map(J).join(", ")} FROM json_each(?2) j WHERE true ORDER BY j.key`,
    newProducts,
  );

  // Clientes.
  const clientCols = without(FIELDS.clients, "id");
  add(
    `UPDATE clients SET ${set(clientCols)} FROM json_each(?2) j WHERE clients.company_id = ?1 AND clients.id = ${J("t")}`,
    data.clients.filter((c) => plan.clientTarget.has(c.id)).map(({ id: ref, ...c }) => ({ ...c, t: plan.clientTarget.get(ref) })),
  );
  const newClients = new Map(data.clients.filter((c) => !plan.clientTarget.has(c.id)).map((c) => [clientKey(c), c]));
  add(
    `INSERT INTO clients (company_id, ${clientCols.join(", ")})
     SELECT ?1, ${clientCols.map(J).join(", ")} FROM json_each(?2) j WHERE true ORDER BY j.key`,
    [...newClients.values()],
  );

  // Pedidos: atualiza os que existem e cria os que faltam. O link público não volta.
  const orderCols = without(FIELDS.orders, "id", "number", "client_id", "created_at");
  const orders = data.orders.map((o) => ({ ...child(o), id: undefined }));
  add(
    `UPDATE orders SET client_id = ${CLIENT_ID}, ${set(orderCols)},
            client_approved_ip_hash = CASE WHEN client_approved_at IS ${J("client_approved_at")} THEN client_approved_ip_hash END
       FROM json_each(?2) j WHERE orders.company_id = ?1 AND orders.number = ${J("number")}`,
    orders,
  );
  add(
    `INSERT INTO orders (company_id, number, client_id, created_by, created_at, ${orderCols.join(", ")})
     SELECT ?1, ${J("number")}, ${CLIENT_ID}, ?3, ${J("created_at")}, ${orderCols.map(J).join(", ")} FROM json_each(?2) j
      WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.company_id = ?1 AND o.number = ${J("number")}) ORDER BY j.key`,
    orders,
    true,
  );

  // Linhas dos pedidos do backup: troca pelo conteúdo do arquivo.
  const numbers = data.orders.map((o) => o.number);
  const IN_ORDERS = "(SELECT o.id FROM orders o WHERE o.company_id = ?1 AND o.number IN (SELECT value FROM json_each(?2)))";
  add(`DELETE FROM order_items WHERE order_id IN ${IN_ORDERS}`, numbers);
  add(`DELETE FROM pedido_parcelas WHERE company_id = ?1 AND pedido_id IN ${IN_ORDERS}`, numbers);
  add(`DELETE FROM stock_movements WHERE order_id IN ${IN_ORDERS}`, numbers);
  const itemCols = without(FIELDS.orderItems, "order_id", "product_id");
  add(
    `INSERT INTO order_items (order_id, product_id, ${itemCols.join(", ")})
     SELECT o.id, p.id, ${itemCols.map(J).join(", ")} FROM json_each(?2) j ${ORDER} LEFT ${PRODUCT} ORDER BY j.key`,
    data.orderItems.map(child),
  );
  const parcelCols = without(FIELDS.installments, "order_id");
  add(
    `INSERT INTO pedido_parcelas (company_id, pedido_id, ${parcelCols.join(", ")})
     SELECT ?1, o.id, ${parcelCols.map(J).join(", ")} FROM json_each(?2) j ${ORDER} ORDER BY j.key`,
    data.installments.map(child),
  );
  // O cancelamento devolve estoque lendo estas linhas; elas precisam bater com o pedido.
  add(
    `INSERT INTO stock_movements (product_id, order_id, delta, reason, created_at, created_by)
     SELECT p.id, o.id, ${["delta", "reason", "created_at"].map(J).join(", ")}, ?3 FROM json_each(?2) j ${ORDER} ${PRODUCT} ORDER BY j.key`,
    data.stockMovements.map(child),
    true,
  );

  // Estoque: valor do backup menos o que saiu em pedidos criados depois dele.
  const backupNumbers = JSON.stringify(numbers);
  const stockRows = data.products.map((p) => ({ p: p.code, stock: p.stock }));
  const STOCK = `MAX(MIN(${J("stock")}, 0), ${J("stock")} + COALESCE((
      SELECT SUM(m.delta) FROM stock_movements m JOIN orders o ON o.id = m.order_id
       WHERE m.product_id = p.id AND o.company_id = ?1 AND o.number NOT IN (SELECT value FROM json_each(?4))), 0))`;
  for (const json of chunks(stockRows)) {
    statements.push(
      db
        .prepare(
          `INSERT INTO stock_movements (product_id, delta, reason, created_by)
           SELECT p.id, ${STOCK} - p.stock, 'Restauração de backup', ?3 FROM json_each(?2) j ${PRODUCT} WHERE ${STOCK} <> p.stock`,
        )
        .bind(companyId, json, userId, backupNumbers),
      db
        .prepare(
          `UPDATE products SET stock = n.stock FROM (SELECT p.id, ${STOCK} AS stock, ?3 AS actor FROM json_each(?2) j ${PRODUCT}) n
            WHERE products.company_id = ?1 AND products.id = n.id`,
        )
        .bind(companyId, json, userId, backupNumbers),
    );
  }

  // Preços de atacado e por cliente dos produtos e clientes do backup.
  const codes = data.products.map((p) => p.code);
  const IN_PRODUCTS = "(SELECT p.id FROM products p WHERE p.company_id = ?1 AND p.code IN (SELECT value FROM json_each(?2)))";
  add(`DELETE FROM produto_faixas_preco WHERE company_id = ?1 AND produto_id IN ${IN_PRODUCTS}`, codes);
  add(
    `INSERT INTO produto_faixas_preco (company_id, produto_id, min_qty, unit_price_cents)
     SELECT ?1, p.id, ${J("min_qty")}, ${J("unit_price_cents")} FROM json_each(?2) j ${PRODUCT} ORDER BY j.key`,
    data.priceTiers.map(child),
  );
  for (const json of chunks([...client.values()])) {
    statements.push(
      db
        .prepare(
          `DELETE FROM cliente_produto_precos WHERE company_id = ?1 AND cliente_id IN (SELECT ${CLIENT_ID} FROM json_each(?2) j)
              AND produto_id IN (SELECT p.id FROM products p WHERE p.company_id = ?1 AND p.code IN (SELECT value FROM json_each(?3)))`,
        )
        .bind(companyId, json, JSON.stringify(codes)),
    );
  }
  add(
    `INSERT INTO cliente_produto_precos (company_id, cliente_id, produto_id, pricing_mode, fixed_price_cents, discount_pct)
     SELECT ?1, ${CLIENT_ID}, p.id, ${["pricing_mode", "fixed_price_cents", "discount_pct"].map(J).join(", ")}
       FROM json_each(?2) j ${PRODUCT} WHERE true ORDER BY j.key
     ON CONFLICT (company_id, cliente_id, produto_id) DO UPDATE SET pricing_mode = excluded.pricing_mode,
       fixed_price_cents = excluded.fixed_price_cents, discount_pct = excluded.discount_pct`,
    data.clientPrices.map(child),
  );

  // Configurações. CNPJ, endereço da loja online, avisos e dono não mudam.
  const companyCols = without(COMPANY_FIELDS, "id");
  const { logo } = data.company;
  statements.push(
    db
      .prepare(`UPDATE companies SET ${companyCols.map((c) => `${c} = ?`).join(", ")}, mime = ?, logo = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(...companyCols.map((c) => data.company[c]), logo?.mime ?? null, logo ? fromBase64(logo.base64).buffer : null, companyId),
  );
  return statements;
}

async function planToken(companyId, raw, plan) {
  const state = JSON.stringify([companyId, plan.summary, [...plan.productTarget], [...plan.clientTarget], raw]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Núcleo de POST /conta/backup/restaurar. → { status, body, cause? }
 * `companyId` é a empresa ativa da sessão; `pageCompanyId`, a que estava na tela.
 */
export async function handleRestoreRequest(db, { userId, companyId, pageCompanyId, step, text: raw, token, confirmed }) {
  const reply = (status, body) => ({ status, body: { ok: status === 200, ...body } });
  if (!userId) return reply(401, { error: "Faça login para continuar." });
  if (!can(await loadCompanyAccess(db, { userId, companyId }), "configuracoes")) {
    return reply(403, { error: "Só o dono da empresa pode restaurar um backup." });
  }
  if (Number(pageCompanyId) !== Number(companyId)) {
    return reply(409, { error: "A empresa em uso mudou em outra aba. Recarregue a página." });
  }
  const parsed = parseBackup(String(raw ?? ""));
  if (!parsed.ok) return reply(400, { error: parsed.error });
  if (parsed.data.company.id !== Number(companyId)) {
    return reply(409, { error: "Este backup é de outra empresa. Só dá para restaurar na empresa de onde ele saiu." });
  }

  const plan = await planRestore(db, companyId, parsed.data);
  if (plan.conflict) return reply(409, { error: plan.conflict });
  const expected = await planToken(companyId, raw, plan);
  if (step === "previa") return reply(200, { summary: plan.summary, token: expected });
  if (step !== "aplicar") return reply(400, { error: "Etapa inválida." });
  if (confirmed !== true) return reply(400, { error: "Confirme a restauração para continuar." });
  if (token !== expected) return reply(409, { error: "Os dados mudaram desde a prévia. Confira a prévia de novo." });

  try {
    await db.batch(restoreStatements(db, { companyId, userId, data: parsed.data, plan }));
  } catch (cause) {
    const changed = /constraint/i.test(String(cause?.message));
    const error = changed
      ? "Os dados mudaram durante a restauração. Nada foi alterado. Confira a prévia de novo."
      : "Não foi possível restaurar agora. Nada foi alterado. Tente de novo.";
    return { ...reply(changed ? 409 : 500, { error }), cause };
  }
  return reply(200, { summary: plan.summary });
}
