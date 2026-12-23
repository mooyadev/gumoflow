// Aviso de erro em produção por e-mail: redação de dados sensíveis, cooldown e degradação.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  ALERT_COOLDOWN_MS,
  ALERT_MAX_PER_HOUR,
  ALERT_TIMEOUT_MS,
  notifyServerError,
  sanitizeErrorText,
  sanitizeStack,
} from "../lib/error-alert.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ENV = { RESEND_API_KEY: "re_chave_teste", ALERT_EMAIL: "alerta@exemplo.com" };
const NOW = Date.parse("2026-12-23T15:00:00Z");

function limitsDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE auth_rate_limits (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_started_at TEXT NOT NULL, locked_until TEXT)");
  return {
    sqlite,
    prepare(sql) {
      let params = [];
      const stmt = {
        bind: (...values) => ((params = values), stmt),
        first: async () => sqlite.prepare(sql).get(...params) ?? null,
        run: async () => sqlite.prepare(sql).run(...params),
      };
      return stmt;
    },
  };
}

function setup({ env = ENV, db = limitsDb(), fetchImpl } = {}) {
  const sent = [];
  const logs = [];
  const base = {
    env, db,
    memory: new Map(),
    log: (line) => logs.push(line),
    fetchImpl: fetchImpl ?? (async (url, init) => (sent.push({ url, ...JSON.parse(init.body) }), Response.json({ id: "1" }))),
  };
  const notify = (over = {}, options = {}) =>
    notifyServerError(
      { error: new TypeError("falhou"), route: "/pedidos/[id]", method: "GET", status: 500, requestId: "8f1a2b3c4d5e6f70-GRU", environment: "produção", ...over },
      { ...base, nowMs: NOW, ...options },
    );
  return { sent, logs, notify, db };
}

test("mensagem: nada de CPF, CNPJ, telefone, e-mail, senha, token, cookie nem conteúdo digitado", () => {
  const secrets = [
    "maria.silva@cliente.com.br", "123.456.789-09", "12345678909", "12.345.678/0001-95", "(65) 99999-1234",
    "+55 65 99999-1234", "65999991234", "minhaSenha!9", "re_AbCdEf123456789", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123",
    "Maria Aparecida", "a3f5c9e1b7d2a3f5c9e1b7d2a3f5c9e1", "gf_session=abc123",
  ];
  const raw = [
    "Falha para maria.silva@cliente.com.br CPF 123.456.789-09 e 12345678909 CNPJ 12.345.678/0001-95",
    "tel (65) 99999-1234, +55 65 99999-1234, 65999991234",
    "password=minhaSenha!9 Authorization: Bearer re_AbCdEf123456789",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123 id a3f5c9e1b7d2a3f5c9e1b7d2a3f5c9e1",
    `Unexpected token 'M', "Maria Aparecida" is not valid JSON`,
    "Cookie: gf_session=abc123; outro=1",
  ];
  for (const line of raw) {
    const clean = sanitizeErrorText(line);
    for (const secret of secrets) assert.ok(!clean.includes(secret), `${secret} vazou em: ${clean}`);
  }
  assert.match(sanitizeErrorText("Cannot read properties of undefined (reading 'total_cents')"), /reading 'total_cents'/);
  assert.match(sanitizeErrorText("D1_ERROR: no such column: o.foo"), /no such column: o\.foo/);
  assert.ok(sanitizeErrorText("x ".repeat(5000)).length <= 500);
});

test("stack: só função, arquivo e linha; a mensagem repetida no topo não entra", () => {
  const stack = [
    "Error: cliente Maria 123.456.789-09",
    "    at loadOrder (/home/joao/projeto/lib/orders.js:12:34)",
    "    at async GET (https://flow.gumovibetech.com.br/p/tokensecreto123?x=1:5:6)",
    "    linha solta com maria@x.com",
  ].join("\n");
  const clean = sanitizeStack(stack);
  assert.match(clean, /at loadOrder \(orders\.js:12:34\)/);
  for (const secret of ["Maria", "123.456", "joao", "tokensecreto123", "maria@x.com"]) assert.ok(!clean.includes(secret), secret);
});

test("e-mail leva só ambiente, rota, método, status, erro, requestId e horário", async () => {
  const { sent, notify } = setup();
  const result = await notify({ error: new Error("falhou para ana@loja.com"), route: "/p/[token]?t=segredo" });
  assert.equal(result.emailed, true);
  assert.deepEqual(sent[0].to, ["alerta@exemplo.com"]);
  const all = JSON.stringify(sent[0]);
  for (const part of ["produção", "/p/[token]", "GET", "500", "8f1a2b3c4d5e6f70-GRU", "23/12/2026"]) assert.ok(all.includes(part), part);
  for (const secret of ["ana@loja.com", "segredo", "re_chave_teste"]) assert.ok(!all.includes(secret), secret);
});

test("requestId e método forjados não levam texto arbitrário ao e-mail", async () => {
  const { sent, notify } = setup();
  await notify({ requestId: "Maria <b>99999</b>", method: "GET\r\nX: maria" });
  assert.ok(!/maria/i.test(JSON.stringify(sent[0])));
});

test("cooldown: mesma rota + erro só avisa 1 vez a cada 15 min, mesmo em isolates diferentes", async () => {
  assert.equal(ALERT_COOLDOWN_MS, 15 * 60_000);
  const { sent, notify } = setup();
  const otherIsolate = { memory: new Map() };
  assert.equal((await notify()).emailed, true);
  assert.equal((await notify()).reason, "cooldown");
  assert.equal((await notify({}, { ...otherIsolate, nowMs: NOW + ALERT_COOLDOWN_MS - 1000 })).reason, "cooldown");
  assert.equal(sent.length, 1);
  assert.equal((await notify({}, { nowMs: NOW + ALERT_COOLDOWN_MS })).emailed, true);
  assert.equal(sent.length, 2);
});

test("cooldown: ids na mensagem não criam avisos novos; outra rota ou outro erro cria", async () => {
  const { sent, notify } = setup();
  await notify({ error: new Error("pedido 101 quebrou") });
  await notify({ error: new Error("pedido 202 quebrou") });
  assert.equal(sent.length, 1);
  await notify({ error: new Error("pedido 101 quebrou"), route: "/catalogo" });
  await notify({ error: new TypeError("outro") });
  assert.equal(sent.length, 3);
});

test("cooldown: rajada simultânea manda um só, e vários erros distintos param no teto por hora", async () => {
  const burst = setup();
  await Promise.all(Array.from({ length: 10 }, () => burst.notify({}, { memory: new Map() })));
  assert.equal(burst.sent.length, 1);

  const flood = setup();
  for (let i = 0; i < ALERT_MAX_PER_HOUR + 5; i += 1) await flood.notify({ route: `/rota-${"x".repeat(i + 1)}` });
  assert.equal(flood.sent.length, ALERT_MAX_PER_HOUR);
});

test("banco fora do ar: avisa assim mesmo e o cooldown em memória segura a repetição", async () => {
  const broken = { prepare() { throw new Error("D1 fora"); } };
  const { sent, notify } = setup({ db: broken });
  assert.equal((await notify()).emailed, true);
  assert.equal((await notify()).reason, "cooldown");
  assert.equal(sent.length, 1);
});

test("sem RESEND_API_KEY ou ALERT_EMAIL: só o log JSON, já sem dados sensíveis", async () => {
  for (const env of [{}, { RESEND_API_KEY: "re_x" }, { ALERT_EMAIL: "a@b.com" }]) {
    const { sent, logs, notify } = setup({ env });
    assert.deepEqual(await notify({ error: new Error("cliente ana@loja.com") }), { emailed: false, reason: "not_configured" });
    assert.equal(sent.length, 0);
    const line = JSON.parse(logs[0]);
    assert.equal(line.event, "server_error");
    assert.equal(line.route, "/pedidos/[id]");
    assert.equal(line.status, 500);
    assert.ok(!logs[0].includes("ana@loja.com"));
  }
});

test("Resend lento ou fora do ar nunca lança e respeita o tempo curto", async () => {
  assert.ok(ALERT_TIMEOUT_MS <= 2500);
  const slow = (url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("abort"))));
  const { notify } = setup({ fetchImpl: slow });
  const started = Date.now();
  assert.equal((await notify({}, { timeoutMs: 40 })).emailed, false);
  assert.ok(Date.now() - started < 1000);
});

test("desvios internos do Next (redirect, notFound) não viram aviso", async () => {
  const { sent, logs, notify } = setup();
  for (const digest of ["NEXT_REDIRECT;replace;/login;307;", "NEXT_HTTP_ERROR_FALLBACK;404", "DYNAMIC_SERVER_USAGE"]) {
    assert.equal((await notify({ error: Object.assign(new Error("x"), { digest }) })).reason, "ignored");
  }
  assert.equal(sent.length + logs.length, 0);
});

test("ligação: instrumentation usa waitUntil e as rotas que engolem o erro avisam", () => {
  assert.match(read("instrumentation.js"), /onRequestError/);
  assert.match(read("lib/report-error.js"), /waitUntil/);
  for (const route of ["login", "forgot-password", "reset-password", "invite"]) {
    assert.match(read(`app/api/auth/${route}/route.js`), /catch \(error\) \{\s*reportServerError\(/, route);
  }
  assert.doesNotMatch(read("lib/error-alert.js") + read("lib/report-error.js"), /ntfy/i);
});
