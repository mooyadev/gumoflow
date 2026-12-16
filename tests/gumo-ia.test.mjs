import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

import {
  flattenInlineTokens,
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from "../lib/markdown.js";

import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_MONTHLY_LIMIT,
  GEMINI_INTERACTIONS_ENDPOINT,
  buildFlowSnapshot,
  buildFlowSystemInstruction,
  callGeminiInteractionsWithRetry,
  countMonthlyAiUsage,
  ensureAiUsageTable,
  getCurrentMonthKey,
  resolveGumoIAConfig,
  runFlowGumoIAChat,
} from "../lib/gumo-ia.js";

function createInMemoryFlowD1() {
  const sqlite = new DatabaseSync(":memory:");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      is_owner INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      pix_enabled INTEGER NOT NULL DEFAULT 0,
      pix_key TEXT,
      pix_name TEXT,
      pix_city TEXT,
      pix_on_quote INTEGER NOT NULL DEFAULT 0,
      theme_mode TEXT NOT NULL DEFAULT 'light',
      theme_accent TEXT NOT NULL DEFAULT 'blue',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER,
      name TEXT NOT NULL,
      phone TEXT,
      document TEXT,
      address TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Geral',
      unit TEXT NOT NULL DEFAULT 'un',
      price_cents INTEGER NOT NULL DEFAULT 0,
      cost_cents INTEGER NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER,
      number INTEGER NOT NULL,
      client_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'orcamento',
      total_cents INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER,
      client_approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER,
      description TEXT NOT NULL,
      unit TEXT,
      quantity INTEGER NOT NULL,
      unit_price_cents INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id TEXT PRIMARY KEY,
      user_email TEXT NOT NULL,
      month_key TEXT NOT NULL,
      model TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_month ON ai_usage_logs(user_email, month_key);
  `);

  function makeStatement(sql, params = []) {
    return {
      bind(...args) {
        return makeStatement(sql, args);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...params);
        return row ?? null;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...params);
        return { results };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...params);
        return { success: true, meta: { changes: Number(info.changes || 0) } };
      },
    };
  }

  return {
    prepare(sql) {
      return makeStatement(sql);
    },
  };
}

function walkJsFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === ".git") continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkJsFiles(full, out);
    } else if (/\.(js|mjs|cjs|ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

test("1. Renderizador Markdown seguro: títulos, negrito, itálico, código, listas e bloqueio de links inseguros", () => {
  const sample = [
    "## Resumo de Vendas",
    "",
    "### **Destaques** do mês",
    "Total vendido: **R$ 12.450,00** com *conversão de 68%* e chave `pix-ativa`.",
    "",
    "- Pedido **#0012** aguardando aprovação",
    "- Produto `AR-03` com estoque zerado",
    "",
    "1. Enviar cobrança no WhatsApp",
    "2. Repor estoque crítico",
    "",
    "> Dica: use [Portal Pix](https://gumoflow.example.com) e ignore [XSS](javascript:alert(1)).",
    "",
    "```text",
    "Olá Maria! Seu pedido #0012 está pronto.",
    "```",
  ].join("\n");

  const blocks = parseMarkdownBlocks(sample);

  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[0].level, 2);
  assert.equal(flattenInlineTokens(blocks[0].tokens), "Resumo de Vendas");

  assert.equal(blocks[1].type, "heading");
  assert.equal(blocks[1].level, 3);
  // Nunca vaza ### nem ** no texto renderizado
  assert.equal(blocks[1].tokens[0].type, "bold");
  assert.equal(flattenInlineTokens(blocks[1].tokens), "Destaques do mês");

  assert.equal(blocks[2].type, "paragraph");
  const pTokens = blocks[2].lines[0];
  assert.ok(pTokens.some((t) => t.type === "bold" && flattenInlineTokens(t.children) === "R$ 12.450,00"));
  assert.ok(pTokens.some((t) => t.type === "italic" && flattenInlineTokens(t.children) === "conversão de 68%"));
  assert.ok(pTokens.some((t) => t.type === "code" && t.text === "pix-ativa"));
  assert.equal(flattenInlineTokens(pTokens).includes("**"), false);

  assert.equal(blocks[3].type, "ul");
  assert.equal(blocks[3].items.length, 2);
  assert.equal(flattenInlineTokens(blocks[3].items[0]), "Pedido #0012 aguardando aprovação");

  assert.equal(blocks[4].type, "ol");
  assert.equal(blocks[4].items.length, 2);
  assert.equal(flattenInlineTokens(blocks[4].items[1]), "Repor estoque crítico");

  assert.equal(blocks[5].type, "blockquote");
  const quoteTokens = blocks[5].lines[0];
  assert.ok(quoteTokens.some((t) => t.type === "link" && t.href === "https://gumoflow.example.com"));
  // Link javascript: deve ser neutralizado para texto puro
  assert.equal(quoteTokens.some((t) => t.type === "link" && String(t.href).startsWith("javascript:")), false);

  assert.equal(blocks[6].type, "code_block");
  assert.equal(blocks[6].code, "Olá Maria! Seu pedido #0012 está pronto.");

  // Inline isolado
  const inline = parseInlineMarkdown("Use **negrito**, *itálico* e `código`.");
  assert.equal(flattenInlineTokens(inline), "Use negrito, itálico e código.");
});

test("2. Retry automático em HTTP 503 e 429 transitório da Gemini Interactions API v1", async () => {
  let attempts503 = 0;
  let sleptMs = [];

  const fetch503ThenOk = async (url, init) => {
    attempts503 += 1;
    assert.equal(url, GEMINI_INTERACTIONS_ENDPOINT);
    assert.equal(init.headers["x-goog-api-key"], "key-retry");
    if (attempts503 === 1) {
      return {
        ok: false,
        status: 503,
        async json() {
          return { error: { message: "Service temporarily unavailable" } };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          id: "int-ok-2",
          status: "completed",
          steps: [
            {
              type: "model_output",
              content: [{ type: "text", text: "### Resumo recuperado após retry" }],
            },
          ],
        };
      },
    };
  };

  const resOk = await callGeminiInteractionsWithRetry({
    apiKey: "key-retry",
    model: DEFAULT_GEMINI_MODEL,
    systemInstruction: "sys",
    input: "Resumo",
    fetchImpl: fetch503ThenOk,
    sleepImpl: async (ms) => {
      sleptMs.push(ms);
    },
    retryDelayMs: 1200,
  });

  assert.equal(resOk.ok, true);
  assert.equal(resOk.retried, true);
  assert.equal(attempts503, 2);
  assert.deepEqual(sleptMs, [1200]);

  // Se persistir 503 na 2ª tentativa -> retorna erro amigável sem loop infinito
  let attemptsFail = 0;
  const fetchAlways503 = async () => {
    attemptsFail += 1;
    return {
      ok: false,
      status: 503,
      async json() {
        return { error: { message: "Overloaded" } };
      },
    };
  };

  const resFail = await callGeminiInteractionsWithRetry({
    apiKey: "key-retry",
    model: DEFAULT_GEMINI_MODEL,
    systemInstruction: "sys",
    input: "Resumo",
    fetchImpl: fetchAlways503,
    sleepImpl: async () => {},
    retryDelayMs: 10,
  });

  assert.equal(resFail.ok, false);
  assert.equal(resFail.status, 503);
  assert.equal(resFail.retried, true);
  assert.equal(attemptsFail, 2);
  assert.ok(resFail.error.includes("sobrecarregada"));
});

test("3. Fallback sem GEMINI_API_KEY, flag GUMO_IA_ENABLED e bloqueio de cota mensal (HTTP 429)", async () => {
  const db = createInMemoryFlowD1();
  await ensureAiUsageTable(db);
  const fixedNow = new Date("2026-12-16T15:00:00.000Z");

  // 3.1 Sem GEMINI_API_KEY -> configured: false sem lançar exceção
  const cfgNoKey = await resolveGumoIAConfig({});
  assert.equal(cfgNoKey.configured, false);
  assert.equal(cfgNoKey.enabled, true);
  assert.equal(cfgNoKey.model, DEFAULT_GEMINI_MODEL);
  assert.equal(cfgNoKey.monthlyLimit, DEFAULT_MONTHLY_LIMIT);

  const fallbackRes = await runFlowGumoIAChat({
    message: "Resumo do mês",
    db,
    companyId: 1,
    userEmail: "dono@loja.com",
    env: {},
    now: fixedNow,
  });
  assert.equal(fallbackRes.configured, false);
  assert.equal(fallbackRes.enabled, true);
  assert.equal(fallbackRes.statusCode, 200);
  assert.ok(fallbackRes.reply.includes("GEMINI_API_KEY"));

  // 3.2 Add-on desabilitado via GUMO_IA_ENABLED=false -> 403
  const disabledRes = await runFlowGumoIAChat({
    message: "Resumo",
    db,
    companyId: 1,
    userEmail: "dono@loja.com",
    env: { GEMINI_API_KEY: "test-key", GUMO_IA_ENABLED: "false" },
    now: fixedNow,
  });
  assert.equal(disabledRes.enabled, false);
  assert.equal(disabledRes.statusCode, 403);

  // 3.3 Cota mensal configurável (limite = 2): 2 sucessos e 3ª bloqueada com 429 sem chamar Gemini
  let fetchCalls = 0;
  const mockOkFetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          id: `int-${fetchCalls}`,
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "text", text: "OK" }] }],
        };
      },
    };
  };

  const envWithLimit = {
    GEMINI_API_KEY: "test-key",
    GEMINI_MODEL: "gemini-4-neon",
    GUMO_IA_MONTHLY_LIMIT: "2",
  };

  const r1 = await runFlowGumoIAChat({
    message: "Pergunta 1",
    db,
    companyId: 1,
    userEmail: "dono@loja.com",
    env: envWithLimit,
    fetchImpl: mockOkFetch,
    now: fixedNow,
  });
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.model, "gemini-4-neon");
  assert.equal(r1.usedThisMonth, 1);
  assert.equal(r1.monthlyLimit, 2);

  const r2 = await runFlowGumoIAChat({
    message: "Pergunta 2",
    db,
    companyId: 1,
    userEmail: "dono@loja.com",
    env: envWithLimit,
    fetchImpl: mockOkFetch,
    now: fixedNow,
  });
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.usedThisMonth, 2);

  // 3ª mensagem no mesmo mês -> 429 e fetchCalls continua 2!
  const r3 = await runFlowGumoIAChat({
    message: "Pergunta 3",
    db,
    companyId: 1,
    userEmail: "dono@loja.com",
    env: envWithLimit,
    fetchImpl: mockOkFetch,
    now: fixedNow,
  });
  assert.equal(r3.statusCode, 429);
  assert.equal(r3.usedThisMonth, 2);
  assert.equal(r3.monthlyLimit, 2);
  assert.equal(fetchCalls, 2);
  assert.ok(r3.error.includes("cota mensal"));

  // Outro usuário tem cota independente
  const otherUserCount = await countMonthlyAiUsage(db, "outro@loja.com", getCurrentMonthKey(fixedNow));
  assert.equal(otherUserCount, 0);
});

test("4. Snapshot operacional D1 (buildFlowSnapshot): dados reais e isolamento estrito por company_id", async () => {
  const db = createInMemoryFlowD1();
  const fixedNow = new Date("2026-12-16T15:00:00.000Z");

  // Empresa 1 (ativa) e Empresa 2 (outra conta — nunca pode vazar!)
  await db
    .prepare("INSERT INTO companies (id, user_id, name, pix_enabled) VALUES (1, 1, 'Distribuidora Sol', 1)")
    .run();
  await db
    .prepare("INSERT INTO companies (id, user_id, name, pix_enabled) VALUES (2, 2, 'Empresa Secreta', 0)")
    .run();

  await db
    .prepare("INSERT INTO clients (id, company_id, name, phone) VALUES (10, 1, 'Padaria Central', '11999990000')")
    .run();
  await db
    .prepare("INSERT INTO clients (id, company_id, name, phone) VALUES (20, 2, 'Cliente Confidencial', '11888880000')")
    .run();

  await db
    .prepare(
      "INSERT INTO products (id, company_id, name, code, unit, price_cents, stock, min_stock, active) VALUES (100, 1, 'Lanterna Tática LED', 'LT-500', 'un', 8900, 0, 5, 1)",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO products (id, company_id, name, code, unit, price_cents, stock, min_stock, active) VALUES (200, 2, 'Produto Secreto B', 'SEC-99', 'un', 99000, 0, 10, 1)",
    )
    .run();

  await db
    .prepare(
      "INSERT INTO orders (id, company_id, number, client_id, status, total_cents, created_at) VALUES (1000, 1, 15, 10, 'aprovado', 35600, datetime('now', '-2 days'))",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO orders (id, company_id, number, client_id, status, total_cents, created_at) VALUES (1001, 1, 16, 10, 'orcamento', 17800, datetime('now', '-5 days'))",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO orders (id, company_id, number, client_id, status, total_cents, created_at) VALUES (2000, 2, 1, 20, 'entregue', 999900, datetime('now', '-1 days'))",
    )
    .run();

  await db
    .prepare(
      "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES (1000, 100, 'Lanterna Tática LED', 'un', 4, 8900)",
    )
    .run();

  const snapshot = await buildFlowSnapshot(db, {
    companyId: 1,
    companyName: "Distribuidora Sol",
    userRole: "dono",
    now: fixedNow,
  });

  assert.equal(snapshot.companyName, "Distribuidora Sol");
  assert.equal(snapshot.last30dSalesCount, 1);
  assert.equal(snapshot.last30dRevenueCents, 35600);
  assert.equal(snapshot.pendingOrders.length, 2); // #0015 aprovado + #0016 orçamento
  assert.equal(snapshot.lowStockProducts.length, 1);
  assert.equal(snapshot.outOfStockCount, 1);
  assert.equal(snapshot.topProducts[0].description, "Lanterna Tática LED");
  assert.equal(snapshot.topClients[0].name, "Padaria Central");
  assert.equal(snapshot.pixEnabled, true);

  const instruction = buildFlowSystemInstruction(snapshot, {
    userName: "Gustavo",
    pathname: "/pedidos",
  });

  assert.ok(instruction.includes("Distribuidora Sol"));
  assert.ok(instruction.includes("Padaria Central"));
  assert.ok(instruction.includes("Lanterna Tática LED"));
  assert.ok(instruction.includes("ZERADO"));
  // Isolamento multi-tenant garantido: nenhum dado da Empresa 2 vaza
  assert.equal(instruction.includes("Empresa Secreta"), false);
  assert.equal(instruction.includes("Cliente Confidencial"), false);
  assert.equal(instruction.includes("Produto Secreto B"), false);
});

test("5. Guardrails obrigatórios: ZERO PRAGMA no repo, wrangler.jsonc intacto, 04A preservado e sem dangerouslySetInnerHTML", () => {
  const repoRoot = fileURLToPath(new URL("../", import.meta.url));
  const dirsToScan = ["app", "lib", "components"];
  const allFiles = dirsToScan.flatMap((d) => walkJsFiles(join(repoRoot, d)));

  assert.ok(allFiles.length > 20);

  for (const filePath of allFiles) {
    const raw = readFileSync(filePath, "utf8");
    const withoutComments = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.equal(
      /\bPRAGMA\b|pragma_table_info/i.test(withoutComments),
      false,
      `Uso proibido de PRAGMA encontrado em ${filePath}`,
    );
  }

  // Sem dangerouslySetInnerHTML no drawer da Gumô IA
  const drawerSource = readFileSync(join(repoRoot, "components/gumo-ia-drawer.js"), "utf8");
  assert.equal(drawerSource.includes("dangerouslySetInnerHTML"), false);

  // wrangler.jsonc preservado intacto
  const wranglerRaw = readFileSync(join(repoRoot, "wrangler.jsonc"), "utf8").replace(
    /^\s*\/\/.*$/gm,
    "",
  );
  const wrangler = JSON.parse(wranglerRaw);
  assert.equal(wrangler.name, "gumo-flow");
  assert.equal(wrangler.d1_databases?.[0]?.binding, "DB");
  assert.equal(wrangler.d1_databases?.[0]?.database_id, "9ebdeecc-681a-43b6-8bd1-e9a07cae00fa");

  // Símbolo oficial 04A (4 paths exatos) preservado no Gumô Flow (sidebar + favicons)
  const expectedPaths = [
    "M 0 45.50 A 45.50 45.50 0 0 1 45.50 0 L 45.50 18.50 A 27.00 27.00 0 0 0 18.50 45.50 Z",
    "M 100 0 A 45.50 45.50 0 0 1 54.50 45.50 L 54.50 27.00 A 27.00 27.00 0 0 0 81.50 0 Z",
    "M 0 54.50 A 45.50 45.50 0 0 1 45.50 100 L 27.00 100 A 27.00 27.00 0 0 0 0 73.00 Z",
    "M 81.50 54.50 L 100 54.50 L 100 100 L 54.50 100 L 54.50 81.50 L 81.50 81.50 Z",
  ];
  for (const relPath of ["app/(app)/brand-logo.js", "app/icon.svg", "public/favicon.svg"]) {
    const content = readFileSync(join(repoRoot, relPath), "utf8");
    for (const d of expectedPaths) {
      assert.equal(content.includes(d), true, `Path 04A ausente em ${relPath}`);
    }
  }

  // Marca oficial da Gumô IA (G modular + peça L #7C3AED + estrela 4 pontas gradiente #7C3AED -> #06B6D4)
  assert.equal(drawerSource.includes("M27.6 10.4A12.5 12.5 0 1 0 22.8 29.5"), true);
  assert.equal(drawerSource.includes("M20 18.2H29.5V25.2C29.5 27.6 27.6 29.5 25.2 29.5H23.8"), true);
  assert.equal(
    drawerSource.includes(
      "M17.5 11.8L18.85 16.15L23.2 17.5L18.85 18.85L17.5 23.2L16.15 18.85L11.8 17.5L16.15 16.15L17.5 11.8Z",
    ),
    true,
  );
  assert.equal(drawerSource.includes("#7C3AED"), true);
  assert.equal(drawerSource.includes("#06B6D4"), true);
});
