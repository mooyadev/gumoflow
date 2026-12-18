import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import {
  aggregateMonthlyAiUsageByCompany,
  handleInternalAiUsageRequest,
  isAuthorizedNucleoSync,
} from "../lib/internal-ai-usage.js";

function createInMemoryUsageD1() {
  const sqlite = new DatabaseSync(":memory:");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL DEFAULT 'hash'
    );
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS company_users (
      company_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'vendedor',
      PRIMARY KEY (company_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id TEXT PRIMARY KEY,
      user_email TEXT NOT NULL,
      month_key TEXT NOT NULL,
      model TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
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

test("1. Autenticação Bearer NUCLEO_SYNC_TOKEN bloqueia com 401 quando ausente, inválido ou sem secret configurado", async () => {
  const db = createInMemoryUsageD1();
  const fixedNow = new Date("2026-12-17T13:00:00.000Z");

  assert.equal(isAuthorizedNucleoSync("Bearer segredo-123", "segredo-123"), true);
  assert.equal(isAuthorizedNucleoSync("Bearer errado", "segredo-123"), false);
  assert.equal(isAuthorizedNucleoSync("Basic segredo-123", "segredo-123"), false);
  assert.equal(isAuthorizedNucleoSync("Bearer segredo-123", ""), false);

  // Sem NUCLEO_SYNC_TOKEN no env -> 401 fail-closed
  const reqNoEnv = new Request("https://flow.gumovibetech.com.br/api/internal/ai-usage", {
    headers: { Authorization: "Bearer qualquer" },
  });
  const resNoEnv = await handleInternalAiUsageRequest(reqNoEnv, { db, env: {}, now: fixedNow });
  assert.equal(resNoEnv.status, 401);

  // Sem header Authorization -> 401
  const reqNoHeader = new Request("https://flow.gumovibetech.com.br/api/internal/ai-usage");
  const resNoHeader = await handleInternalAiUsageRequest(reqNoHeader, {
    db,
    env: { NUCLEO_SYNC_TOKEN: "tok-super-secreto" },
    now: fixedNow,
  });
  assert.equal(resNoHeader.status, 401);

  // Token incorreto -> 401
  const reqWrong = new Request("https://flow.gumovibetech.com.br/api/internal/ai-usage", {
    headers: { Authorization: "Bearer tok-errado" },
  });
  const resWrong = await handleInternalAiUsageRequest(reqWrong, {
    db,
    env: { NUCLEO_SYNC_TOKEN: "tok-super-secreto" },
    now: fixedNow,
  });
  assert.equal(resWrong.status, 401);
});

test("2. GET /api/internal/ai-usage agrega ai_usage_logs por empresa e mês sem expor conversas", async () => {
  const db = createInMemoryUsageD1();
  const fixedNow = new Date("2026-12-17T13:00:00.000Z");

  await db.prepare("INSERT INTO users (id, name, email) VALUES (1, 'Ana Dona', 'ana@sol.com')").run();
  await db.prepare("INSERT INTO users (id, name, email) VALUES (2, 'Beto Vendedor', 'beto@sol.com')").run();
  await db.prepare("INSERT INTO users (id, name, email) VALUES (3, 'Carlos Dono', 'carlos@norte.com')").run();

  await db.prepare("INSERT INTO companies (id, user_id, name) VALUES (10, 1, 'Distribuidora Sol')").run();
  await db.prepare("INSERT INTO companies (id, user_id, name) VALUES (20, 3, 'Atacado Norte')").run();
  await db.prepare("INSERT INTO company_users (company_id, user_id, role) VALUES (10, 2, 'vendedor')").run();

  // Mês 2026-12: Distribuidora Sol (Ana: 2 + Beto: 3 = 5), Atacado Norte (Carlos: 2)
  const logs = [
    ["l1", "ana@sol.com", "2026-12", "gemini-4-hydrogen"],
    ["l2", "ana@sol.com", "2026-12", "gemini-4-hydrogen"],
    ["l3", "beto@sol.com", "2026-12", "gemini-4-hydrogen"],
    ["l4", "beto@sol.com", "2026-12", "gemini-4-hydrogen"],
    ["l5", "beto@sol.com", "2026-12", "gemini-4-hydrogen"],
    ["l6", "carlos@norte.com", "2026-12", "gemini-4-hydrogen"],
    ["l7", "carlos@norte.com", "2026-12", "gemini-4-hydrogen"],
    // Mês anterior 2026-11 não deve contaminar 2026-12
    ["l8", "carlos@norte.com", "2026-11", "gemini-4-hydrogen"],
  ];

  for (const [id, email, monthKey, model] of logs) {
    await db
      .prepare("INSERT INTO ai_usage_logs (id, user_email, month_key, model) VALUES (?, ?, ?, ?)")
      .bind(id, email, monthKey, model)
      .run();
  }

  const req = new Request("https://flow.gumovibetech.com.br/api/internal/ai-usage", {
    headers: { Authorization: "Bearer tok-valido-2026" },
  });
  const res = await handleInternalAiUsageRequest(req, {
    db,
    env: { NUCLEO_SYNC_TOKEN: "tok-valido-2026" },
    now: fixedNow,
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.product, "gumoflow");
  assert.equal(res.body.month_key, "2026-12");
  assert.equal(res.body.messages_limit, 200);
  assert.equal(res.body.total_messages_used, 7);
  assert.equal(res.body.companies.length, 2);

  // Ordenado por maior consumo primeiro
  assert.deepEqual(res.body.companies[0], {
    company_id: 10,
    company_name: "Distribuidora Sol",
    month_key: "2026-12",
    messages_used: 5,
    messages_limit: 200,
    limit_scope: "company",
    limit_source: "default",
  });
  assert.deepEqual(res.body.companies[1], {
    company_id: 20,
    company_name: "Atacado Norte",
    month_key: "2026-12",
    messages_used: 2,
    messages_limit: 200,
    limit_scope: "company",
    limit_source: "default",
  });

  // Garante que nenhuma chave de conversa ou email vaza no payload
  const serialized = JSON.stringify(res.body);
  assert.equal(serialized.includes("ana@sol.com"), false);
  assert.equal(serialized.includes("beto@sol.com"), false);
  assert.equal(serialized.includes("prompt"), false);

  // Filtro por mês específico (?month=2026-11)
  const reqNov = new Request("https://flow.gumovibetech.com.br/api/internal/ai-usage?month=2026-11", {
    headers: { Authorization: "Bearer tok-valido-2026" },
  });
  const resNov = await handleInternalAiUsageRequest(reqNov, {
    db,
    env: { NUCLEO_SYNC_TOKEN: "tok-valido-2026" },
    now: fixedNow,
  });
  assert.equal(resNov.status, 200);
  assert.equal(resNov.body.month_key, "2026-11");
  assert.equal(resNov.body.companies.length, 1);
  assert.equal(resNov.body.companies[0].company_name, "Atacado Norte");
  assert.equal(resNov.body.companies[0].messages_used, 1);

  // Valida que o route handler existe e usa handleInternalAiUsageRequest
  const routeSrc = readFileSync(
    new URL("../app/api/internal/ai-usage/route.js", import.meta.url),
    "utf8",
  );
  assert.match(routeSrc, /export async function GET/);
  assert.match(routeSrc, /handleInternalAiUsageRequest/);

  // Valida função pura diretamente
  const direct = await aggregateMonthlyAiUsageByCompany(db, { monthKey: "2026-12" });
  assert.equal(direct.length, 2);
});
