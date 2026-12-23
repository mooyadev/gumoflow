import { getCloudflareContext } from "@opennextjs/cloudflare";
import { seedClients, seedOrders, seedProducts } from "./seed.js";
import { SEED_ADMIN_EMAIL, seedAdminAccount } from "./seed-admin.js";

const SCHEMA_SQL = [
  "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS companies (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL DEFAULT '', mime TEXT, logo BLOB, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS company_users (company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (company_id, user_id))",
  "CREATE TABLE IF NOT EXISTS clients (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER, name TEXT NOT NULL, phone TEXT, document TEXT, address TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER, name TEXT NOT NULL, code TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Geral', unit TEXT NOT NULL DEFAULT 'un', price_cents INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0, min_stock INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, UNIQUE (company_id, code))",
  "CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER, number INTEGER NOT NULL, client_id INTEGER NOT NULL REFERENCES clients(id), status TEXT NOT NULL DEFAULT 'orcamento', total_cents INTEGER NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (company_id, number))",
  "CREATE TABLE IF NOT EXISTS order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INTEGER REFERENCES products(id), description TEXT NOT NULL, unit TEXT, quantity INTEGER NOT NULL, unit_price_cents INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS stock_movements (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id), delta INTEGER NOT NULL, reason TEXT NOT NULL, order_id INTEGER REFERENCES orders(id), created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS product_images (product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE, mime TEXT NOT NULL, bytes BLOB NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, company_name TEXT, created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), used_at TEXT)",
  "CREATE TABLE IF NOT EXISTS company (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL DEFAULT '', mime TEXT, logo BLOB, updated_at TEXT NOT NULL DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS ai_usage_logs (id TEXT PRIMARY KEY, user_email TEXT NOT NULL, month_key TEXT NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))",
  "CREATE TABLE IF NOT EXISTS password_reset_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, purpose TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS auth_rate_limits (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_started_at TEXT NOT NULL, locked_until TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)",
  "CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id)",
  "CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_month ON ai_usage_logs(user_email, month_key)",
  "CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_hash ON password_reset_tokens(token_hash)",
].join("\n");

// v4 (1.6.5): orders.share_token garantido em bancos zerados, sessões com hash
// SHA-256 e desativação do convite legado. Bancos já na v3 rodam só migrateV4.
// v5 (1.9.0): trava atômica de status (orders.status_lock), tema por usuário,
// cota de IA por empresa (company_id em ai_usage_logs) e provisionamento 1-clique.
// v6 (1.12.0): tabela de preço por cliente (cliente_produto_precos), desconto padrão
// e dados fiscais do cliente, SKU/marca/NCM no produto e origem do preço no item.
// v7 (1.13.0): atacado por quantidade (produto_faixas_preco) e embalagem
// (products.min_qty / pack_multiple).
// v8: products.updated_at (criação/edição de produto) e índices (company_id, updated_at)
// em pedidos e produtos para a telemetria de atividade do Gumô Núcleo (Health Score).
// v9 (1.14.0): PDF comercial — orders.valid_until (validade do orçamento),
// frete_cents, servicos_cents e observacoes.
// v10 (1.15.0): condição de pagamento, vendedor e comissão no pedido
// (orders.payment_terms / vendedor_nome / comissao_pct) e recebíveis (pedido_parcelas).
// O estoque mínimo do produto continua em products.min_stock (ADR-018).
// v11 (1.16.0): foto do produto no R2 (product_images.r2_key / content_hash /
// size_bytes, com o BLOB no D1 como fallback) e texto lido da embalagem pela IA
// (products.descricao / caracteristicas).
// v12 (1.17.0): WhatsApp da empresa (companies.whatsapp, capa do catálogo) e links
// leves do catálogo em PDF (catalogo_links).
// v13 (1.18.0): Catálogo online público com carrinho → rascunho no Flow + WhatsApp.
// companies: catalogo_ativo, catalogo_slug, catalogo_exibir_preco, catalogo_ocultar_sem_estoque.
// orders.origin (fonte do pedido, ex.: 'catalogo_online').
// tabela catalogo_pedidos (ligação 1-para-1 entre pedido e dados do comprador anônimo).
// v14 (1.19.0): radar de abertura do orçamento (orders.viewed_at / last_viewed_at /
// view_count, tabela quote_view_hits para o debounce), aceite digital do cliente
// (orders.client_approved_by / client_approved_note / client_approved_ip_hash) e push
// opcional (companies.ntfy_topic). Ver ADR-022.
// v15 (1.20.0): radar de clientes inativos (clients.last_contacted_at) e repetir pedido
// (orders.repeated_from_order_id e repeat_notice, JSON do aviso ao vendedor). Ver ADR-023.
export const SCHEMA_VERSION = 16;

const PERFORMANCE_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token)",
  "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_orders_company_created ON orders(company_id, created_at DESC, id DESC)",
  "CREATE INDEX IF NOT EXISTS idx_orders_company_status ON orders(company_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)",
  "CREATE INDEX IF NOT EXISTS idx_products_company_name ON products(company_id, name)",
  "CREATE INDEX IF NOT EXISTS idx_products_company_active_stock ON products(company_id, active, stock, min_stock)",
  "CREATE INDEX IF NOT EXISTS idx_clients_company_name ON clients(company_id, name)",
  "CREATE INDEX IF NOT EXISTS idx_company_users_user ON company_users(user_id, company_id)",
  "CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_month ON ai_usage_logs(user_email, month_key)",
  "CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_hash ON password_reset_tokens(token_hash)",
];

let schemaReady = false;
let schemaPromise = null;

function quote(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

function seedSql(adminEmail) {
  const author = `(SELECT id FROM users WHERE email = ${quote(adminEmail)})`;
  const company = `(SELECT id FROM companies WHERE user_id = (SELECT id FROM users WHERE email = ${quote(adminEmail)}) ORDER BY id LIMIT 1)`;
  const statements = [];

  for (const client of seedClients) {
    statements.push(
      `INSERT INTO clients (company_id, name, phone, document, address) VALUES (${company}, ${quote(client.name)}, ${quote(client.phone)}, ${quote(client.document)}, ${quote(client.address)});`,
    );
  }

  for (const product of seedProducts) {
    statements.push(
      `INSERT INTO products (company_id, name, code, category, unit, price_cents, stock, min_stock) VALUES (${company}, ${quote(product.name)}, ${quote(product.code)}, ${quote(product.category)}, ${quote(product.unit)}, ${product.price}, ${product.stock}, ${product.min});`,
    );
    statements.push(
      `INSERT INTO stock_movements (product_id, delta, reason, created_by) VALUES ((SELECT id FROM products WHERE code = ${quote(product.code)} AND company_id = ${company}), ${product.stock}, 'Entrada inicial', ${author});`,
    );
  }

  let number = 1;
  for (const order of seedOrders) {
    const items = order.items.map((item) => {
      const product = seedProducts.find((candidate) => candidate.code === item.code);
      return { ...product, quantity: item.quantity };
    });
    const total = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const offset = `-${order.daysAgo} days`;
    const clientName = seedClients[order.clientIndex].name;

    statements.push(
      `INSERT INTO orders (company_id, number, client_id, status, total_cents, created_by, created_at, updated_at) VALUES (${company}, ${number}, (SELECT id FROM clients WHERE name = ${quote(clientName)} AND company_id = ${company}), ${quote(order.status)}, ${total}, ${author}, datetime('now', ${quote(offset)}), datetime('now', ${quote(offset)}));`,
    );

    for (const item of items) {
      statements.push(
        `INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES ((SELECT id FROM orders WHERE number = ${number} AND company_id = ${company}), (SELECT id FROM products WHERE code = ${quote(item.code)} AND company_id = ${company}), ${quote(item.name)}, ${quote(item.unit)}, ${item.quantity}, ${item.price});`,
      );
    }
    number += 1;
  }

  return statements.join("\n");
}

async function readSchemaVersion(db) {
  try {
    const meta = await db
      .prepare("SELECT value FROM app_meta WHERE key = 'schema_version'")
      .first();
    return Number(meta?.value ?? 0);
  } catch {
    return 0;
  }
}

async function writeSchemaVersion(db, version) {
  await db
    .prepare(
      "INSERT INTO app_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(String(version))
    .run();
}

async function ensureIndexes(db) {
  await db.batch(PERFORMANCE_INDEXES.map((sql) => db.prepare(sql)));
}

export async function ensureSchema(db, env = process.env) {
  const currentVersion = await readSchemaVersion(db);
  if (currentVersion >= SCHEMA_VERSION) return;

  // Banco já na v3 ou mais novo: aplica só os passos incrementais. A migração inteira
  // cria empresa para quem não tem uma própria (vendedor convidado) e não pode repetir.
  // Compare com SCHEMA_VERSION, nunca com um número fixo: ele envelhece a cada versão.
  if (currentVersion >= 3 && currentVersion < SCHEMA_VERSION) {
    if (currentVersion === 3) await migrateV4(db);
    if (currentVersion <= 4) await migrateV5(db);
    if (currentVersion <= 5) await migrateV6(db);
    if (currentVersion <= 6) await migrateV7(db);
    if (currentVersion <= 7) await migrateV8(db);
    if (currentVersion <= 8) await migrateV9(db);
    if (currentVersion <= 9) await migrateV10(db);
    if (currentVersion <= 10) await migrateV11(db);
    if (currentVersion <= 11) await migrateV12(db);
    if (currentVersion <= 12) await migrateV13(db);
    if (currentVersion <= 13) await migrateV14(db);
    if (currentVersion <= 14) await migrateV15(db);
    await migrateV16(db);
    await writeSchemaVersion(db, SCHEMA_VERSION);
    return;
  }

  await db.exec(SCHEMA_SQL);
  await migrate(db);
  await ensureIndexes(db);
  const seeded = await seed(db, env);
  if (seeded.demoData) await seedPhotos(db);
  await writeSchemaVersion(db, SCHEMA_VERSION);
}

// Bancos antigos não têm a coluna da foto. Adiciona uma vez.
async function migrate(db) {
  const table = await db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products'")
    .first();
  if (table && !String(table.sql).includes("image_url")) {
    await db.exec("ALTER TABLE products ADD COLUMN image_url TEXT");
  }

  await addColumn(db, "clients", "company_id INTEGER");
  await addColumn(db, "products", "company_id INTEGER");
  await addColumn(db, "orders", "company_id INTEGER");

  await addColumn(db, "invites", "company_id INTEGER");
  await addColumn(db, "clients", "active", "INTEGER NOT NULL DEFAULT 1");
  await addColumn(db, "users", "recovery_hash TEXT");
  await addColumn(db, "users", "recovery_created_at TEXT");
  await addColumn(db, "companies", "archived_at TEXT");
  await addColumn(db, "company_users", "role", "TEXT NOT NULL DEFAULT 'vendedor'");
  await ensureCompanyScope(db);
  // ATENÇÃO: o rebuild recria `orders` sem colunas adicionadas antes dele.
  // Colunas de `orders` e `products` só podem ser adicionadas DEPOIS desta linha
  // (antes, `share_token` era criada aqui em cima e perdida em bancos zerados).
  await rebuildForCompanySequences(db);
  await markPlatformOwner(db);

  // Configurações de cobrança via Pix por empresa e aprovação do cliente no link público.
  await addColumn(db, "companies", "pix_enabled", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "companies", "pix_key", "TEXT");
  await addColumn(db, "companies", "pix_name", "TEXT");
  await addColumn(db, "companies", "pix_city", "TEXT");
  await addColumn(db, "companies", "pix_on_quote", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "orders", "client_approved_at", "TEXT");
  await addColumn(db, "products", "cost_cents", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "companies", "theme_mode", "TEXT NOT NULL DEFAULT 'light'");
  await addColumn(db, "companies", "theme_accent", "TEXT NOT NULL DEFAULT 'blue'");

  // Autenticação oficial E-mail/Senha (PBKDF2) + convites/recuperação via Resend (v1.6.0).
  await addColumn(db, "users", "password_hash", "TEXT");
  await addColumn(db, "users", "auth_provider", "TEXT NOT NULL DEFAULT 'password'");
  await addColumn(db, "users", "password_updated_at", "TEXT");
  await addColumn(db, "users", "active", "INTEGER NOT NULL DEFAULT 1");

  await migrateV4(db);
  await migrateV5(db);
  await migrateV6(db);
  await migrateV7(db);
  await migrateV8(db);
  await migrateV9(db);
  await migrateV10(db);
  await migrateV11(db);
  await migrateV12(db);
  await migrateV13(db);
  await migrateV14(db);
  await migrateV15(db);
  await migrateV16(db);
}

// v16 — idempotente (sqlite_master, nada de pragma), só acrescenta. Perfil por pessoa
// na empresa: `permissions` guarda a lista JSON de módulos do perfil "personalizado" e
// `active` desliga o acesso só a esta empresa. Quem já existe mantém o papel e segue ativo.
export async function migrateV16(db) {
  await addColumn(db, "company_users", "permissions", "TEXT");
  await addColumn(db, "company_users", "active", "INTEGER NOT NULL DEFAULT 1");
}

// v15 (1.20.0) — idempotente (sqlite_master, nada de pragma), só acrescenta.
// `repeated_from_order_id` não é chave estrangeira: a exclusão de login apaga os pedidos
// em lote e a origem é só uma referência para a tela (lida sempre com company_id).
export async function migrateV15(db) {
  await addColumn(db, "clients", "last_contacted_at", "TEXT");
  await addColumn(db, "orders", "repeated_from_order_id", "INTEGER");
  await addColumn(db, "orders", "repeat_notice", "TEXT");
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_orders_company_client ON orders(company_id, client_id)")
    .run();
}

// v14 (1.19.0) — idempotente (sqlite_master, nada de pragma), só acrescenta.
// `quote_view_hits` guarda a última abertura contada por (pedido, hash do IP), só para
// o debounce de 60s; linhas com mais de 1 dia são apagadas a cada abertura contada.
export async function migrateV14(db) {
  await addColumn(db, "orders", "viewed_at", "TEXT");
  await addColumn(db, "orders", "last_viewed_at", "TEXT");
  await addColumn(db, "orders", "view_count", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "orders", "client_approved_by", "TEXT");
  await addColumn(db, "orders", "client_approved_note", "TEXT");
  await addColumn(db, "orders", "client_approved_ip_hash", "TEXT");
  await addColumn(db, "companies", "ntfy_topic", "TEXT");
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS quote_view_hits (
         order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
         company_id INTEGER NOT NULL,
         ip_hash TEXT NOT NULL,
         counted_at TEXT NOT NULL,
         PRIMARY KEY (order_id, ip_hash)
       )`,
    )
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_quote_view_hits_company ON quote_view_hits(company_id, counted_at)")
    .run();
}

// v13 (1.18.0) — idempotente (sqlite_master, nada de pragma).
// Catálogo online público com carrinho → rascunho no Flow + WhatsApp.
// companies: 4 colunas de configuração do catálogo público.
// orders.origin: rastreamento da origem do pedido (ex.: 'catalogo_online').
// catalogo_pedidos: ligação 1-para-1 entre o rascunho de orçamento e os dados do
//   comprador anônimo (nome, whatsapp, empresa/cnpj, observações).
// Índice único de slug em companies (WHERE catalogo_slug IS NOT NULL).
export async function migrateV13(db) {
  await addColumn(db, "companies", "catalogo_ativo", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "companies", "catalogo_slug", "TEXT");
  await addColumn(db, "companies", "catalogo_exibir_preco", "INTEGER NOT NULL DEFAULT 1");
  await addColumn(db, "companies", "catalogo_ocultar_sem_estoque", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "orders", "origin", "TEXT");
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS catalogo_pedidos (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         company_id INTEGER NOT NULL,
         order_id INTEGER REFERENCES orders(id),
         nome TEXT NOT NULL,
         whatsapp TEXT NOT NULL,
         empresa_cnpj TEXT,
         observacoes TEXT,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`,
    )
    .run();
  await db.batch(
    [
      "CREATE INDEX IF NOT EXISTS idx_catalogo_pedidos_company ON catalogo_pedidos(company_id, created_at DESC)",
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_catalogo_pedidos_order ON catalogo_pedidos(order_id)",
    ].map((sql) => db.prepare(sql)),
  );
  // Índice único parcial para slug (apenas quando preenchido).
  // O SQLite aceita WHERE em índices (partial index), mas não com IS NOT NULL
  // em todos os drivers antigos — usamos o IF NOT EXISTS para ser idempotente.
  await db
    .prepare(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_catalogo_slug ON companies(catalogo_slug) WHERE catalogo_slug IS NOT NULL",
    )
    .run();
}

// v12 — idempotente (sqlite_master, nada de pragma). `catalogo_links` guarda só o
// token, a empresa e as opções do catálogo (JSON); o PDF é gerado na hora, com os
// preços atuais. Expira sozinho (expires_at).
export async function migrateV12(db) {
  await addColumn(db, "companies", "whatsapp", "TEXT");
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS catalogo_links (
         token TEXT PRIMARY KEY,
         company_id INTEGER NOT NULL,
         options TEXT NOT NULL,
         created_by INTEGER,
         created_at TEXT NOT NULL DEFAULT (datetime('now')),
         expires_at TEXT NOT NULL
       )`,
    )
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_catalogo_links_company ON catalogo_links(company_id, created_at)")
    .run();
}

// v11 — idempotente (sqlite_master, nada de pragma). `products` só depois do rebuild
// (esta função roda no fim de `migrate`). Com a foto no R2, `product_images.bytes`
// fica vazio (X'') e `r2_key` aponta o objeto; sem R2, os bytes seguem no D1.
export async function migrateV11(db) {
  await addColumn(db, "products", "descricao", "TEXT");
  await addColumn(db, "products", "caracteristicas", "TEXT");
  await addColumn(db, "product_images", "r2_key", "TEXT");
  await addColumn(db, "product_images", "content_hash", "TEXT");
  await addColumn(db, "product_images", "size_bytes", "INTEGER");
}

// v10 — idempotente (sqlite_master, nada de pragma). Colunas de `orders` só depois do
// rebuild (esta função roda no fim de `migrate`). Valor da parcela em centavos
// (valor_cents, ADR-013). O índice único (pedido_id, numero_parcela) deixa a geração
// das parcelas idempotente (INSERT OR IGNORE em lib/receivables.js).
export async function migrateV10(db) {
  await addColumn(db, "orders", "payment_terms", "TEXT");
  await addColumn(db, "orders", "vendedor_nome", "TEXT");
  await addColumn(db, "orders", "comissao_pct", "REAL DEFAULT 0");
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS pedido_parcelas (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         company_id INTEGER NOT NULL,
         pedido_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
         numero_parcela INTEGER NOT NULL CHECK (numero_parcela >= 1),
         valor_cents INTEGER NOT NULL CHECK (valor_cents >= 0),
         vencimento TEXT NOT NULL,
         status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago', 'atrasado')),
         paid_at TEXT,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`,
    )
    .run();
  await db.batch(
    [
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_parcelas_pedido_numero ON pedido_parcelas(pedido_id, numero_parcela)",
      "CREATE INDEX IF NOT EXISTS idx_parcelas_company_status_venc ON pedido_parcelas(company_id, status, vencimento)",
    ].map((sql) => db.prepare(sql)),
  );
}

// v9 — idempotente (sqlite_master, nada de pragma). Colunas de `orders` só depois do
// rebuild (esta função roda no fim de `migrate`). Valores em centavos (ADR-013).
// valid_until NULL em orçamentos antigos = 7 dias após a criação (regra anterior,
// aplicada na leitura por quoteValidUntil em lib/order-commercial.js).
export async function migrateV9(db) {
  await addColumn(db, "orders", "valid_until", "TEXT");
  await addColumn(db, "orders", "frete_cents", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "orders", "servicos_cents", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "orders", "observacoes", "TEXT");
}

// v8 — idempotente. `products.updated_at` fica NULL em produtos antigos (o SQLite não
// aceita DEFAULT datetime('now') em ADD COLUMN): só criação/edição a partir daqui conta.
// Os índices deixam MAX(updated_at) e a contagem dos últimos 7 dias por empresa em
// busca indexada (sem varrer a tabela) — ver lib/internal-ai-usage.js.
export async function migrateV8(db) {
  await addColumn(db, "products", "updated_at", "TEXT");
  await db.batch(
    [
      "CREATE INDEX IF NOT EXISTS idx_orders_company_updated ON orders(company_id, updated_at)",
      "CREATE INDEX IF NOT EXISTS idx_products_company_updated ON products(company_id, updated_at)",
    ].map((sql) => db.prepare(sql)),
  );
}

// v7 — idempotente; mesmas regras da v6 (sqlite_master, nada de pragma).
// Faixas em centavos (INTEGER), como o resto do sistema (ADR-013/ADR-015).
export async function migrateV7(db) {
  await addColumn(db, "products", "min_qty", "INTEGER NOT NULL DEFAULT 1");
  await addColumn(db, "products", "pack_multiple", "INTEGER NOT NULL DEFAULT 1");
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS produto_faixas_preco (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         company_id INTEGER NOT NULL,
         produto_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
         min_qty INTEGER NOT NULL CHECK (min_qty >= 2),
         unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0)
       )`,
    )
    .run();
  await db.batch(
    [
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_pfp_company_product_qty ON produto_faixas_preco(company_id, produto_id, min_qty)",
    ].map((sql) => db.prepare(sql)),
  );
}

// v6 — idempotente; colunas conferidas via sqlite_master (D1 não aceita comandos de pragma).
// Roda no fim da migração completa e sozinha em bancos v3/v4/v5.
// `products.unit` (já existente, padrão 'un') é a "unidade" comercial do produto.
export async function migrateV6(db) {
  // Cliente B2B: desconto padrão sobre o catálogo e dados fiscais secundários.
  await addColumn(db, "clients", "default_discount_pct", "REAL DEFAULT 0");
  await addColumn(db, "clients", "inscricao_estadual TEXT");
  await addColumn(db, "clients", "ponto_referencia TEXT");
  // Produto: identificação comercial/fiscal.
  await addColumn(db, "products", "sku TEXT");
  await addColumn(db, "products", "marca TEXT");
  await addColumn(db, "products", "ncm TEXT");
  // Item do pedido: de onde veio o preço e qual era o preço do catálogo na hora.
  await addColumn(db, "order_items", "price_source TEXT");
  await addColumn(db, "order_items", "list_price_cents INTEGER");
  await addColumn(db, "order_items", "discount_pct REAL");

  // Preço em centavos (INTEGER), como todo o resto do sistema: nada de ponto flutuante em dinheiro.
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS cliente_produto_precos (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         company_id INTEGER NOT NULL,
         cliente_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
         produto_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
         pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('fixed', 'discount_pct')),
         fixed_price_cents INTEGER CHECK (fixed_price_cents IS NULL OR fixed_price_cents >= 0),
         discount_pct REAL CHECK (discount_pct IS NULL OR (discount_pct >= 0 AND discount_pct <= 100)),
         updated_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`,
    )
    .run();
  await db.batch(
    [
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_cpp_company_client_product ON cliente_produto_precos(company_id, cliente_id, produto_id)",
      "CREATE INDEX IF NOT EXISTS idx_cpp_company_product ON cliente_produto_precos(company_id, produto_id)",
    ].map((sql) => db.prepare(sql)),
  );
}

// v5 — idempotente. Roda no fim da migração completa e sozinha em bancos v3/v4.
// Colunas de `orders` só podem ser adicionadas depois do rebuild (ver migrate).
export async function migrateV5(db) {
  // Trava atômica das mudanças de status (estoque aplicado uma única vez).
  await addColumn(db, "orders", "status_lock TEXT");
  // Expiração automática do link público /p/[token] (30 dias ao gerar/trocar).
  await addColumn(db, "orders", "share_expires_at TEXT");
  // Tema escolhido pela própria pessoa: '' = segue a empresa; light, dark ou system.
  await addColumn(db, "users", "theme_mode", "TEXT NOT NULL DEFAULT ''");
  // Provisionamento 1-clique (Gumô Núcleo): CNPJ só com dígitos e cota de IA da empresa.
  await addColumn(db, "companies", "cnpj TEXT");
  await addColumn(db, "companies", "ai_monthly_limit INTEGER");
  // Telemetria de IA por empresa estável (company_id) em vez de por e-mail.
  // Bancos antigos podem não ter a tabela (ela nascia sob demanda na primeira conversa).
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS ai_usage_logs (id TEXT PRIMARY KEY, user_email TEXT NOT NULL, month_key TEXT NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))",
    )
    .run();
  await addColumn(db, "ai_usage_logs", "company_id INTEGER");

  await db.batch(
    [
      "CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_company_month ON ai_usage_logs(company_id, month_key)",
      "CREATE INDEX IF NOT EXISTS idx_movements_order ON stock_movements(order_id)",
      "CREATE INDEX IF NOT EXISTS idx_companies_cnpj ON companies(cnpj)",
    ].map((sql) => db.prepare(sql)),
  );

  // Links públicos criados antes da expiração ganham 30 dias a partir da migração,
  // em vez de expirarem de uma vez no deploy. Roda uma única vez.
  const shareApplied = await db
    .prepare("INSERT INTO app_meta (key, value) VALUES ('share_link_expiry', 'v1') ON CONFLICT(key) DO NOTHING")
    .run();
  if (Number(shareApplied?.meta?.changes ?? 0) > 0) {
    await db
      .prepare(
        "UPDATE orders SET share_expires_at = datetime('now', '+30 days') WHERE share_token IS NOT NULL AND share_expires_at IS NULL",
      )
      .run();
  }

  // E-mails da IA passam a ser gravados em minúsculas: a cota usa `user_email = ?`
  // e aproveita o índice (user_email, month_key). Normaliza o histórico uma vez.
  const applied = await db
    .prepare("INSERT INTO app_meta (key, value) VALUES ('ai_usage_lowercase', 'v1') ON CONFLICT(key) DO NOTHING")
    .run();
  if (Number(applied?.meta?.changes ?? 0) > 0) {
    await db
      .prepare(
        "UPDATE ai_usage_logs SET user_email = LOWER(TRIM(user_email)) WHERE user_email <> LOWER(TRIM(user_email))",
      )
      .run();
    // Histórico sem company_id: liga à empresa própria do login (ou à primeira em que
    // ele é membro), a mesma regra que a telemetria usava antes da v1.9.0.
    await db
      .prepare(
        `UPDATE ai_usage_logs
            SET company_id = COALESCE(
              (SELECT c.id FROM companies c JOIN users u ON u.id = c.user_id
                WHERE LOWER(u.email) = ai_usage_logs.user_email ORDER BY c.id LIMIT 1),
              (SELECT cu.company_id FROM company_users cu JOIN users u ON u.id = cu.user_id
                WHERE LOWER(u.email) = ai_usage_logs.user_email ORDER BY cu.company_id LIMIT 1)
            )
          WHERE company_id IS NULL`,
      )
      .run();
  }
}

// v4 — idempotente. Roda no fim da migração completa (bancos zerados) e sozinha
// em bancos que já estavam na v3.
async function migrateV4(db) {
  // Link público do pedido: coluna + índice único (precisa vir depois do rebuild).
  await addColumn(db, "orders", "share_token TEXT");
  await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_share ON orders(share_token)");

  const applied = await db
    .prepare("SELECT value FROM app_meta WHERE key = 'migration_v4'")
    .first();
  if (applied) return;

  await db.batch([
    // Sessões passam a guardar o hash SHA-256 do token. As sessões antigas (token
    // em texto puro) são encerradas uma vez: o próximo acesso pede login de novo.
    db.prepare("DELETE FROM sessions"),
    // Convite legado (/convite/[token]) foi desativado: invalida os pendentes.
    db.prepare("UPDATE invites SET used_at = datetime('now') WHERE used_at IS NULL"),
    db.prepare("INSERT INTO app_meta (key, value) VALUES ('migration_v4', 'v1') ON CONFLICT(key) DO NOTHING"),
  ]);
}

// Só o dono do Gumô Flow cria login para clientes novos.
async function markPlatformOwner(db) {
  await addColumn(db, "users", "is_owner", "INTEGER NOT NULL DEFAULT 0");

  const marked = await db
    .prepare("SELECT value FROM app_meta WHERE key = 'platform_owner'")
    .first();
  if (marked) return;

  await db.prepare("UPDATE users SET is_owner = 1 WHERE email = ?").bind(SEED_ADMIN_EMAIL).run();
  await db
    .prepare("INSERT INTO app_meta (key, value) VALUES ('platform_owner', 'v1') ON CONFLICT(key) DO NOTHING")
    .run();
}

// Código do produto e número do pedido passam a ser únicos por empresa.
// A tabela antiga tinha UNIQUE na coluna; no SQLite só um rebuild tira essa regra.
async function rebuildForCompanySequences(db) {
  const done = await db
    .prepare("SELECT value FROM app_meta WHERE key = 'company_sequences'")
    .first();
  if (done) return;

  // D1 sempre valida chaves estrangeiras. Por isso as tabelas filhas são
  // copiadas para backups, esvaziadas, e restauradas depois do rebuild.
  const steps = [
    "DROP TABLE IF EXISTS products_new",
    "DROP TABLE IF EXISTS orders_new",
    "DROP TABLE IF EXISTS order_items_backup",
    "DROP TABLE IF EXISTS product_images_backup",
    "DROP TABLE IF EXISTS stock_movements_backup",

    `CREATE TABLE products_new (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       company_id INTEGER,
       name TEXT NOT NULL,
       code TEXT NOT NULL,
       category TEXT NOT NULL DEFAULT 'Geral',
       unit TEXT NOT NULL DEFAULT 'un',
       price_cents INTEGER NOT NULL DEFAULT 0,
       stock INTEGER NOT NULL DEFAULT 0,
       min_stock INTEGER NOT NULL DEFAULT 0,
       active INTEGER NOT NULL DEFAULT 1,
       image_url TEXT,
       UNIQUE (company_id, code)
     )`,
    `INSERT INTO products_new (id, company_id, name, code, category, unit, price_cents, stock, min_stock, active, image_url)
     SELECT id, company_id, name, code, category, unit, price_cents, stock, min_stock, active, image_url FROM products`,

    `CREATE TABLE orders_new (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       company_id INTEGER,
       number INTEGER NOT NULL,
       client_id INTEGER NOT NULL REFERENCES clients(id),
       status TEXT NOT NULL DEFAULT 'orcamento',
       total_cents INTEGER NOT NULL DEFAULT 0,
       created_by INTEGER REFERENCES users(id),
       created_at TEXT NOT NULL DEFAULT (datetime('now')),
       updated_at TEXT NOT NULL DEFAULT (datetime('now')),
       UNIQUE (company_id, number)
     )`,
    `INSERT INTO orders_new (id, company_id, number, client_id, status, total_cents, created_by, created_at, updated_at)
     SELECT id, company_id, number, client_id, status, total_cents, created_by, created_at, updated_at FROM orders`,

    "CREATE TABLE order_items_backup AS SELECT * FROM order_items",
    "CREATE TABLE product_images_backup AS SELECT * FROM product_images",
    "CREATE TABLE stock_movements_backup AS SELECT * FROM stock_movements",
    "DELETE FROM order_items",
    "DELETE FROM product_images",
    "DELETE FROM stock_movements",

    "DROP TABLE orders",
    "DROP TABLE products",
    "ALTER TABLE products_new RENAME TO products",
    "ALTER TABLE orders_new RENAME TO orders",

    `INSERT INTO order_items (id, order_id, product_id, description, unit, quantity, unit_price_cents)
     SELECT id, order_id, product_id, description, unit, quantity, unit_price_cents FROM order_items_backup`,
    `INSERT INTO product_images (product_id, mime, bytes, updated_at)
     SELECT product_id, mime, bytes, updated_at FROM product_images_backup`,
    `INSERT INTO stock_movements (id, product_id, delta, reason, order_id, created_by, created_at)
     SELECT id, product_id, delta, reason, order_id, created_by, created_at FROM stock_movements_backup`,

    "DROP TABLE order_items_backup",
    "DROP TABLE product_images_backup",
    "DROP TABLE stock_movements_backup",

    "CREATE INDEX IF NOT EXISTS idx_products_company ON products(company_id)",
    "CREATE INDEX IF NOT EXISTS idx_orders_company ON orders(company_id)",
    "CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)",

    "INSERT INTO app_meta (key, value) VALUES ('company_sequences', 'v1')",
  ];

  await db.batch(steps.map((sql) => db.prepare(sql)));
}

async function hasColumn(db, table, column) {
  const row = await db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .bind(table)
    .first();
  if (!row?.sql) return false;
  const colName = String(column || "").trim().split(/\s+/)[0];
  if (!colName) return false;
  return new RegExp(`(?:^|[,(\\s"\`])${colName}(?=[\\s,)"\`]|$)`, "i").test(String(row.sql));
}

async function addColumn(db, table, column, sql) {
  if (await hasColumn(db, table, column)) return;
  const definition = sql ? `${column} ${sql}` : column;
  try {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  } catch (error) {
    // Outra requisição pode ter criado a coluna ao mesmo tempo.
    if (!/duplicate column name/i.test(String(error))) throw error;
  }
}

// Cada usuário tem pelo menos uma empresa. Dados antigos ficam na primeira.
async function ensureCompanyScope(db) {
  // db.exec divide o texto por linha: use prepare para SQL de várias linhas.
  await db
    .prepare(
      `INSERT INTO companies (user_id, name, mime, logo, updated_at)
       SELECT u.id,
              COALESCE(NULLIF((SELECT name FROM company WHERE id = 1), ''), 'Minha empresa'),
              (SELECT mime FROM company WHERE id = 1),
              (SELECT logo FROM company WHERE id = 1),
              datetime('now')
         FROM users u
        WHERE NOT EXISTS (SELECT 1 FROM companies c WHERE c.user_id = u.id)`,
    )
    .run();

  const first = "(SELECT MIN(id) FROM companies)";
  await db.prepare(`UPDATE clients SET company_id = ${first} WHERE company_id IS NULL`).run();
  await db.prepare(`UPDATE products SET company_id = ${first} WHERE company_id IS NULL`).run();
  await db.prepare(`UPDATE orders SET company_id = ${first} WHERE company_id IS NULL`).run();
}

// Liga as fotos de exemplo aos produtos do seed, uma vez por banco.
async function seedPhotos(db) {
  const applied = await db
    .prepare("INSERT INTO app_meta (key, value) VALUES ('seed_photos', 'v1') ON CONFLICT(key) DO NOTHING")
    .run();
  if (applied.meta.changes === 0) return;

  const statements = seedProducts
    .filter((product) => product.photo)
    .map((product) =>
      db
        .prepare(
          "UPDATE products SET image_url = ? WHERE code = ? AND company_id = (SELECT MIN(id) FROM companies)",
        )
        .bind(product.photo, product.code),
    );

  if (statements.length > 0) await db.batch(statements);
}

async function seed(db, env = process.env) {
  return seedAdminAccount(db, env, {
    onCreated: async ({ demoData }) => {
      await ensureCompanyScope(db);
      if (demoData) await db.exec(seedSql(SEED_ADMIN_EMAIL));
    },
  });
}

export async function getDB() {
  const { env } = await getCloudflareContext({ async: true });
  if (!env?.DB) throw new Error("Banco de dados (D1) não configurado.");
  // Uma única checagem de schema por isolate do Worker, evitando repetir queries a cada request.
  if (!schemaReady) {
    if (!schemaPromise) {
      schemaPromise = ensureSchema(env.DB)
        .then(() => {
          schemaReady = true;
        })
        .catch((error) => {
          schemaReady = false;
          schemaPromise = null;
          throw error;
        });
    }
    await schemaPromise;
  }
  return env.DB;
}

export async function all(sql, params = []) {
  const db = await getDB();
  const { results } = await db.prepare(sql).bind(...params).all();
  return results ?? [];
}

export async function get(sql, params = []) {
  const rows = await all(sql, params);
  return rows[0] ?? null;
}

export async function run(sql, params = []) {
  const db = await getDB();
  return db.prepare(sql).bind(...params).run();
}
