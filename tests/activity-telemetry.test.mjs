// Telemetria de atividade para o Health Score do Gumô Núcleo (migração v8):
// última atividade e ações em 7 dias por empresa (pedidos + produtos), via índices
// (company_id, updated_at), sem expor nomes de clientes/produtos nem valores.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, SCHEMA_VERSION } from "../lib/db.js";
import {
  ACTIVITY_WINDOW_DAYS,
  aggregateCompanyActivity,
  handleInternalAiUsageRequest,
  sqliteUtcToIso,
} from "../lib/internal-ai-usage.js";

function createD1(sqlite = new DatabaseSync(":memory:")) {
  function prepare(sql) {
    let params = [];
    const stmt = {
      bind(...values) {
        params = values;
        return stmt;
      },
      async first() {
        return sqlite.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
      },
      runSync() {
        return sqlite.prepare(sql).run(...params);
      },
    };
    return stmt;
  }
  return {
    sqlite,
    prepare,
    async exec(text) {
      for (const line of String(text).split("\n")) if (line.trim()) sqlite.exec(line);
    },
    async batch(statements) {
      return statements.map((s) => s.runSync());
    },
  };
}

const run = (db, sql, ...params) => db.sqlite.prepare(sql).run(...params);
const NOW = new Date("2026-12-21T15:00:00.000Z");

async function seeded() {
  const db = createD1();
  await ensureSchema(db, {});
  const user = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', 'dono@a.com.br', 'h')").lastInsertRowid);
  const mk = (name, created) =>
    Number(run(db, "INSERT INTO companies (user_id, name, created_at) VALUES (?, ?, ?)", user, name, created).lastInsertRowid);
  const ativa = mk("Ativa", "2026-12-01 10:00:00");
  const parada = mk("Parada", "2026-11-01 10:00:00");
  const nova = mk("Nova", "2026-12-20 10:00:00");
  const client = Number(run(db, "INSERT INTO clients (company_id, name) VALUES (?, 'Cliente X')", ativa).lastInsertRowid);
  const clientP = Number(run(db, "INSERT INTO clients (company_id, name) VALUES (?, 'Cliente Y')", parada).lastInsertRowid);
  const order = (company, cli, number, at) =>
    run(db, "INSERT INTO orders (company_id, number, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", company, number, cli, at, at);
  order(ativa, client, 1, "2026-12-20 09:00:00");
  order(ativa, client, 2, "2026-12-10 09:00:00"); // fora da janela de 7 dias
  order(parada, clientP, 1, "2026-12-05 09:00:00");
  run(db, "INSERT INTO products (company_id, name, code, updated_at) VALUES (?, 'Parafuso', 'P1', '2026-12-21 12:00:00')", ativa);
  run(db, "INSERT INTO products (company_id, name, code) VALUES (?, 'Antigo', 'P2')", parada); // sem updated_at (legado)
  return { db, ids: { ativa, parada, nova } };
}

test("migração v8: products.updated_at e índices (company_id, updated_at), sem pragma", async () => {
  const db = createD1();
  await ensureSchema(db, {});
  assert.equal(SCHEMA_VERSION, 11);
  const sqlOf = (name) => String(db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(name)?.sql ?? "");
  assert.match(sqlOf("products"), /\bupdated_at\b/);
  assert.match(sqlOf("idx_orders_company_updated"), /orders\(company_id, updated_at\)/);
  assert.match(sqlOf("idx_products_company_updated"), /products\(company_id, updated_at\)/);

  // Banco v7 sobe só o passo incremental (v8).
  db.sqlite.exec("DROP INDEX idx_orders_company_updated");
  run(db, "UPDATE app_meta SET value = '7' WHERE key = 'schema_version'");
  await ensureSchema(db, {});
  assert.ok(sqlOf("idx_orders_company_updated"));
  assert.equal(db.sqlite.prepare("SELECT value FROM app_meta WHERE key = 'schema_version'").get().value, String(SCHEMA_VERSION));

  const src = fs.readFileSync(new URL("../lib/db.js", import.meta.url), "utf8");
  assert.equal(/PRAGMA\s/i.test(src), false);
});

test("atividade: última ação, tipo e ações em 7 dias por empresa (inclui quem não usou IA)", async () => {
  const { db, ids } = await seeded();
  const activity = await aggregateCompanyActivity(db, { now: NOW });
  const by = Object.fromEntries(activity.map((a) => [a.company_id, a]));
  assert.equal(ACTIVITY_WINDOW_DAYS, 7);

  assert.deepEqual(by[ids.ativa], {
    company_id: ids.ativa,
    company_name: "Ativa",
    onboarded_at: "2026-12-01T10:00:00Z",
    last_activity_at: "2026-12-21T12:00:00Z",
    last_activity_kind: "produto",
    actions_7d: 2,
  });
  assert.equal(by[ids.parada].last_activity_at, "2026-12-05T09:00:00Z");
  assert.equal(by[ids.parada].last_activity_kind, "pedido");
  assert.equal(by[ids.parada].actions_7d, 0);
  assert.equal(by[ids.nova].last_activity_at, null);
  assert.equal(by[ids.nova].actions_7d, 0);
  assert.equal(by[ids.nova].onboarded_at, "2026-12-20T10:00:00Z");
});

test("atividade: consultas usam os índices (company_id, updated_at), sem varrer orders/products", async () => {
  const { db } = await seeded();
  const src = fs.readFileSync(new URL("../lib/internal-ai-usage.js", import.meta.url), "utf8");
  const sql = src.slice(src.indexOf("SELECT c.id AS company_id"), src.indexOf("LIMIT ${ACTIVITY_MAX_COMPANIES}"));
  const plan = db.sqlite
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all("2026-12-14 15:00:00", "2026-12-14 15:00:00")
    .map((r) => r.detail)
    .join("\n");
  assert.match(plan, /idx_orders_company_updated/);
  assert.match(plan, /idx_products_company_updated/);
  assert.equal(/SCAN (o|p)\b|SCAN orders|SCAN products/.test(plan), false, plan);
});

test("GET /api/internal/ai-usage: activity aditivo, sem dados sensíveis", async () => {
  const { db } = await seeded();
  const req = new Request("https://flow.gumovibetech.com.br/api/internal/ai-usage", {
    headers: { Authorization: "Bearer tk" },
  });
  const res = await handleInternalAiUsageRequest(req, { db, env: { NUCLEO_SYNC_TOKEN: "tk" }, now: NOW });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.companies), "contrato antigo preservado");
  assert.equal(res.body.activity_window_days, 7);
  assert.equal(res.body.activity.length, 3);
  const dump = JSON.stringify(res.body.activity);
  for (const leaked of ["Cliente X", "Parafuso", "dono@a.com.br", "total_cents"]) {
    assert.equal(dump.includes(leaked), false, leaked);
  }
  const anon = await handleInternalAiUsageRequest(new Request("https://x/api/internal/ai-usage"), { db, env: { NUCLEO_SYNC_TOKEN: "tk" }, now: NOW });
  assert.equal(anon.status, 401);
});

test("sqliteUtcToIso: formato do datetime('now') e ISO", () => {
  assert.equal(sqliteUtcToIso("2026-12-21 13:45:00"), "2026-12-21T13:45:00Z");
  assert.equal(sqliteUtcToIso("2026-12-21T13:45:00.000Z"), "2026-12-21T13:45:00Z");
  assert.equal(sqliteUtcToIso(""), null);
  assert.equal(sqliteUtcToIso(null), null);
});

test("produto criado/editado grava updated_at (catálogo e importação)", () => {
  const catalog = fs.readFileSync(new URL("../app/(app)/catalogo/actions.js", import.meta.url), "utf8");
  assert.match(catalog, /active, sku, marca, ncm, min_qty, pack_multiple, descricao, caracteristicas, updated_at\)/);
  assert.match(catalog, /pack_multiple = \?, updated_at = datetime\('now'\)/);
  assert.match(catalog, /ncm = \?, descricao = \?, caracteristicas = \?, updated_at = datetime\('now'\)/);
  const imp = fs.readFileSync(new URL("../app/(app)/importar/actions.js", import.meta.url), "utf8");
  assert.match(imp, /min_stock, active, updated_at\)/);
});
