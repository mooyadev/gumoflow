// Autopreenchimento por CNPJ: dígitos verificadores, normalização dos 3 provedores
// (BrasilAPI, Minha Receita, CNPJ.ws), cascata com mock de fetch (sem rede), cache 24 h
// e mesclagem sem sobrescrever o que a pessoa digitou.
import test from "node:test";
import assert from "node:assert/strict";

import {
  cleanCnpj,
  formatCnpj,
  formatCnpjAddress,
  formatCpfOrCnpj,
  isValidCnpj,
  normalizeSituacao,
  planCnpjAutofill,
  shouldLookupCnpj,
  situacaoLabel,
  situacaoTone,
} from "../lib/cnpj-format.js";
import {
  CNPJ_PROVIDERS,
  CNPJ_PROVIDER_TIMEOUT_MS,
  cnpjResponseHeaders,
  createCnpjCache,
  lookupCnpj,
  normalizeBrasilApi,
  normalizeCnpjWs,
  normalizeMinhaReceita,
} from "../lib/cnpj-lookup.js";

const VALID = "11.222.333/0001-81";
const VALID_DIGITS = "11222333000181";

// --- Fixtures no formato real de cada provedor --------------------------------
const BRASILAPI = {
  cnpj: VALID_DIGITS,
  razao_social: "EMPRESA EXEMPLO LTDA",
  nome_fantasia: "EXEMPLO",
  descricao_situacao_cadastral: "ATIVA",
  email: "Contato@Exemplo.com.br",
  ddd_telefone_1: "6533221100",
  cep: "78005000",
  descricao_tipo_de_logradouro: "AVENIDA",
  logradouro: "GETULIO VARGAS",
  numero: "1000",
  complemento: "SALA 2",
  bairro: "CENTRO NORTE",
  municipio: "CUIABA",
  uf: "MT",
  cnae_fiscal: 6201501,
  cnae_fiscal_descricao: "Desenvolvimento de programas de computador sob encomenda",
};
const MINHARECEITA = { ...BRASILAPI, descricao_situacao_cadastral: "BAIXADA", email: null, ddd_telefone_1: "" };
const CNPJWS = {
  razao_social: "EMPRESA EXEMPLO LTDA",
  estabelecimento: {
    cnpj: VALID_DIGITS,
    nome_fantasia: "EXEMPLO",
    situacao_cadastral: "Suspensa",
    email: "financeiro@exemplo.com.br",
    ddd1: "65",
    telefone1: "999887766",
    cep: "78005000",
    tipo_logradouro: "Avenida",
    logradouro: "Getulio Vargas",
    numero: "1000",
    complemento: null,
    bairro: "Centro Norte",
    cidade: { nome: "Cuiabá" },
    estado: { sigla: "mt" },
    atividade_principal: { id: "6201501", subclasse: "6201-5/01", descricao: "Desenvolvimento de programas de computador sob encomenda" },
  },
};

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** fetch falso: cada provedor responde conforme `plan[id]` (função ou Response). */
function mockFetch(plan) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const provider = CNPJ_PROVIDERS.find((p) => url === p.url(VALID_DIGITS) || String(url).startsWith(p.url("").replace(/\/$/, "")));
    calls.push({ url: String(url), provider: provider?.id, signal: init?.signal });
    const step = plan[provider?.id];
    if (!step) throw new TypeError("fetch failed");
    return typeof step === "function" ? step() : step.clone();
  };
  return { fetchImpl, calls };
}

const noCache = null;

// --- 1. Dígitos verificadores --------------------------------------------------
test("CNPJ: dígitos verificadores válidos e inválidos", () => {
  for (const ok of [VALID, VALID_DIGITS, "04.252.011/0001-10", "60.746.948/0001-12", "00.000.000/0001-91"]) {
    assert.equal(isValidCnpj(ok), true, ok);
  }
  for (const bad of ["11.222.333/0001-80", "11222333000182", "00.000.000/0000-00", "11111111111111", "1122233300018", "", null, "abc", "123.456.789-09"]) {
    assert.equal(isValidCnpj(bad), false, String(bad));
  }
  assert.equal(cleanCnpj(" 11.222.333/0001-81 "), VALID_DIGITS);
  assert.equal(formatCnpj(VALID_DIGITS), VALID);
  assert.equal(formatCnpj("1122233"), "11.222.33");
  assert.equal(formatCpfOrCnpj("12345678909"), "123.456.789-09", "CPF mantém a máscara de CPF");
  assert.equal(formatCpfOrCnpj(VALID_DIGITS), VALID);
  assert.equal(shouldLookupCnpj("123.456.789-09"), false, "CPF de 11 dígitos nunca dispara a busca");
  assert.equal(shouldLookupCnpj(VALID), true);
  assert.equal(shouldLookupCnpj("11.222.333/0001-80"), false);
});

test("CNPJ inválido → 400 em pt-BR sem chamar nenhum provedor", async () => {
  const { fetchImpl, calls } = mockFetch({ brasilapi: json(200, BRASILAPI) });
  for (const bad of ["11.222.333/0001-80", "123", "", "11.222.333/0001-8199"]) {
    const res = await lookupCnpj(bad, { fetchImpl, cache: noCache });
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.code, "CNPJ_INVALID");
    assert.match(res.body.error, /CNPJ inválido/);
  }
  assert.equal(calls.length, 0);
});

// --- 2. Normalização dos 3 provedores -------------------------------------------
test("normalização: BrasilAPI, Minha Receita e CNPJ.ws saem no mesmo formato", () => {
  const keys = ["cnpj", "razao_social", "nome_fantasia", "situacao_cadastral", "email", "telefone", "cep", "logradouro", "numero", "complemento", "bairro", "cidade", "uf", "cnae_principal", "source", "contato_sugerido", "email_sugerido", "telefone_sugerido"];

  const a = normalizeBrasilApi(BRASILAPI, VALID_DIGITS);
  assert.deepEqual(Object.keys(a), keys);
  assert.deepEqual(a, {
    cnpj: VALID,
    razao_social: "EMPRESA EXEMPLO LTDA",
    nome_fantasia: "EXEMPLO",
    situacao_cadastral: "ATIVA",
    email: "contato@exemplo.com.br",
    telefone: "(65) 3322-1100",
    cep: "78005-000",
    logradouro: "AVENIDA GETULIO VARGAS",
    numero: "1000",
    complemento: "SALA 2",
    bairro: "CENTRO NORTE",
    cidade: "CUIABA",
    uf: "MT",
    cnae_principal: "6201-5/01 - Desenvolvimento de programas de computador sob encomenda",
    source: "brasilapi",
    contato_sugerido: "",
    email_sugerido: "contato@exemplo.com.br",
    telefone_sugerido: "(65) 3322-1100",
  });

  const b = normalizeMinhaReceita(MINHARECEITA, VALID_DIGITS);
  assert.deepEqual(Object.keys(b), keys);
  assert.equal(b.source, "minhareceita");
  assert.equal(b.situacao_cadastral, "BAIXADA");
  assert.equal(b.email, "");
  assert.equal(b.telefone, "");
  assert.equal(b.logradouro, "AVENIDA GETULIO VARGAS");

  const c = normalizeCnpjWs(CNPJWS, VALID_DIGITS);
  assert.deepEqual(Object.keys(c), keys);
  assert.deepEqual(c, {
    cnpj: VALID,
    razao_social: "EMPRESA EXEMPLO LTDA",
    nome_fantasia: "EXEMPLO",
    situacao_cadastral: "SUSPENSA",
    email: "financeiro@exemplo.com.br",
    telefone: "(65) 99988-7766",
    cep: "78005-000",
    logradouro: "Avenida Getulio Vargas",
    numero: "1000",
    complemento: "",
    bairro: "Centro Norte",
    cidade: "Cuiabá",
    uf: "MT",
    cnae_principal: "6201-5/01 - Desenvolvimento de programas de computador sob encomenda",
    source: "cnpjws",
    contato_sugerido: "",
    email_sugerido: "financeiro@exemplo.com.br",
    telefone_sugerido: "(65) 99988-7766",
  });

  // Resposta vazia não quebra o normalizador.
  assert.equal(normalizeCnpjWs({}, VALID_DIGITS).razao_social, "");
  assert.equal(normalizeBrasilApi(null, VALID_DIGITS).cnpj, VALID);
});

test("situação cadastral: rótulo e tom do selo", () => {
  assert.equal(normalizeSituacao("Ativa"), "ATIVA");
  assert.equal(normalizeSituacao("INAPTA "), "INAPTA");
  assert.equal(situacaoTone("ATIVA"), "ok");
  assert.equal(situacaoTone("Suspensa"), "warn");
  assert.equal(situacaoTone("INAPTA"), "warn");
  assert.equal(situacaoTone("BAIXADA"), "danger");
  assert.equal(situacaoTone("NULA"), "danger");
  assert.equal(situacaoTone(""), "neutral");
  assert.equal(situacaoLabel("BAIXADA"), "Baixada");
});

// --- 3. Cascata com mock de fetch ------------------------------------------------
test("cascata: 1º provedor responde → nem chama os outros (timeout de 4 s por provedor)", async () => {
  const { fetchImpl, calls } = mockFetch({ brasilapi: json(200, BRASILAPI) });
  const res = await lookupCnpj(VALID, { fetchImpl, cache: noCache });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.source, "brasilapi");
  assert.deepEqual(calls.map((c) => c.provider), ["brasilapi"]);
  assert.equal(calls[0].url, `https://brasilapi.com.br/api/cnpj/v1/${VALID_DIGITS}`);
  assert.ok(calls[0].signal, "AbortSignal de timeout aplicado");
  assert.equal(CNPJ_PROVIDER_TIMEOUT_MS, 4000);
});

test("cascata: 1º falha → 2º responde (timeout, rede, 429 e 5xx)", async () => {
  const failures = {
    timeout: () => {
      throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    },
    rede: () => {
      throw new TypeError("fetch failed");
    },
    "429": () => json(429, { message: "Too many requests" }),
    "500": () => json(500, { message: "erro" }),
    "503": () => json(503, {}),
  };
  for (const [name, failure] of Object.entries(failures)) {
    const { fetchImpl, calls } = mockFetch({ brasilapi: failure, minhareceita: json(200, MINHARECEITA) });
    const res = await lookupCnpj(VALID_DIGITS, { fetchImpl, cache: noCache });
    assert.equal(res.status, 200, name);
    assert.equal(res.body.data.source, "minhareceita", name);
    assert.deepEqual(calls.map((c) => c.provider), ["brasilapi", "minhareceita"], name);
    assert.equal(calls[1].url, `https://minhareceita.org/${VALID_DIGITS}`);
  }
});

test("cascata: 1º e 2º falham → 3º (CNPJ.ws) responde", async () => {
  const { fetchImpl, calls } = mockFetch({
    brasilapi: json(502, {}),
    minhareceita: () => {
      throw Object.assign(new Error("abort"), { name: "AbortError" });
    },
    cnpjws: json(200, CNPJWS),
  });
  const res = await lookupCnpj(VALID, { fetchImpl, cache: noCache });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.source, "cnpjws");
  assert.equal(res.body.data.situacao_cadastral, "SUSPENSA");
  assert.deepEqual(calls.map((c) => c.provider), ["brasilapi", "minhareceita", "cnpjws"]);
  assert.equal(calls[2].url, `https://publica.cnpj.ws/cnpj/${VALID_DIGITS}`);
  assert.deepEqual(res.attempts.map((a) => a.reason), ["http_502", "timeout"]);
});

test("cascata: 404 de CNPJ inexistente encerra sem cair no próximo provedor", async () => {
  const { fetchImpl, calls } = mockFetch({
    brasilapi: json(404, { message: "CNPJ não encontrado" }),
    minhareceita: json(200, MINHARECEITA),
  });
  const res = await lookupCnpj(VALID, { fetchImpl, cache: noCache });
  assert.equal(res.status, 404);
  assert.equal(res.body.code, "CNPJ_NOT_FOUND");
  assert.match(res.body.error, /não encontrado/);
  assert.deepEqual(calls.map((c) => c.provider), ["brasilapi"]);

  // 404 vindo do 2º provedor também encerra (o 3º não é chamado).
  const second = mockFetch({ brasilapi: json(503, {}), minhareceita: json(404, {}), cnpjws: json(200, CNPJWS) });
  const res2 = await lookupCnpj(VALID, { fetchImpl: second.fetchImpl, cache: noCache });
  assert.equal(res2.status, 404);
  assert.deepEqual(second.calls.map((c) => c.provider), ["brasilapi", "minhareceita"]);
});

test("cascata: todos falham → 503 amigável", async () => {
  const { fetchImpl, calls } = mockFetch({
    brasilapi: json(429, {}),
    minhareceita: json(500, {}),
    // cnpjws ausente → erro de rede
  });
  const res = await lookupCnpj(VALID, { fetchImpl, cache: noCache });
  assert.equal(res.status, 503);
  assert.equal(res.body.code, "CNPJ_UNAVAILABLE");
  assert.match(res.body.error, /manualmente/);
  assert.equal(calls.length, 3);
  assert.deepEqual(res.attempts.map((a) => a.reason), ["http_429", "http_500", "network"]);
  assert.equal(cnpjResponseHeaders(503)["Cache-Control"], "no-store");
});

test("cascata: resposta 200 ilegível ou vazia conta como falha do provedor", async () => {
  const { fetchImpl, calls } = mockFetch({
    brasilapi: () => new Response("<html>bloqueado</html>", { status: 200 }),
    minhareceita: json(200, {}),
    cnpjws: json(200, CNPJWS),
  });
  const res = await lookupCnpj(VALID, { fetchImpl, cache: noCache });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.source, "cnpjws");
  assert.equal(calls.length, 3);
});

// --- 4. Cache de 24 h ---------------------------------------------------------------
test("cache 24 h: CNPJ encontrado não chama os provedores de novo; expira depois de 24 h", async () => {
  const cache = createCnpjCache({ cacheStorage: null });
  const { fetchImpl, calls } = mockFetch({ brasilapi: json(200, BRASILAPI) });
  const t0 = Date.parse("2026-12-19T12:00:00Z");

  const first = await lookupCnpj(VALID, { fetchImpl, cache, nowMs: t0 });
  assert.equal(first.cached, false);
  const second = await lookupCnpj(VALID_DIGITS, { fetchImpl, cache, nowMs: t0 + 60_000 });
  assert.equal(second.status, 200);
  assert.equal(second.cached, true);
  assert.equal(calls.length, 1);

  const later = await lookupCnpj(VALID, { fetchImpl, cache, nowMs: t0 + 24 * 60 * 60 * 1000 + 1 });
  assert.equal(later.cached, false);
  assert.equal(calls.length, 2);
  assert.equal(cnpjResponseHeaders(200)["Cache-Control"], "private, max-age=86400");

  // 404 e 503 não entram no cache.
  const notFound = mockFetch({ brasilapi: json(404, {}) });
  const cache2 = createCnpjCache({ cacheStorage: null });
  await lookupCnpj(VALID, { fetchImpl: notFound.fetchImpl, cache: cache2 });
  await lookupCnpj(VALID, { fetchImpl: notFound.fetchImpl, cache: cache2 });
  assert.equal(notFound.calls.length, 2);
  assert.equal(cache2.size(), 0);
});

test("cache: usa a Cache API da Cloudflare quando disponível", async () => {
  const store = new Map();
  const cacheStorage = {
    async match(req) {
      const body = store.get(req.url);
      return body ? new Response(body, { status: 200 }) : undefined;
    },
    async put(req, res) {
      store.set(req.url, await res.text());
    },
  };
  const { fetchImpl, calls } = mockFetch({ brasilapi: json(200, BRASILAPI) });
  await lookupCnpj(VALID, { fetchImpl, cache: createCnpjCache({ cacheStorage }) });
  assert.equal(store.size, 1);
  // Outro isolate (memória vazia) reaproveita a Cache API.
  const res = await lookupCnpj(VALID, { fetchImpl, cache: createCnpjCache({ cacheStorage }) });
  assert.equal(res.cached, true);
  assert.equal(calls.length, 1);
});

// --- 5. Mesclagem no formulário -------------------------------------------------------
test("autopreenchimento: preenche só campos vazios e separa o que a pessoa já digitou", () => {
  const plan = planCnpjAutofill(
    { name: "Meu nome", email: "", phone: "(65) 3322-1100", city: "" },
    { name: "EXEMPLO", email: "contato@exemplo.com.br", phone: "(65) 3322-1100", city: "CUIABA", uf: "" }
  );
  assert.deepEqual(plan.fills, { email: "contato@exemplo.com.br", city: "CUIABA" });
  assert.deepEqual(plan.conflicts, { name: "EXEMPLO" });
  assert.equal(
    formatCnpjAddress(normalizeBrasilApi(BRASILAPI, VALID_DIGITS)),
    "AVENIDA GETULIO VARGAS, 1000, SALA 2 - CENTRO NORTE, CUIABA/MT, 78005-000"
  );
});

// --- 6. Integração no Gumô Flow -------------------------------------------------------
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("Flow: rota autenticada /api/cnpj/[cnpj], /clientes (CPF nunca busca) e /conta", () => {
  const route = read("app/api/cnpj/[cnpj]/route.js");
  assert.match(route, /export const dynamic = "force-dynamic"/);
  assert.match(route, /const user = await getUser\(\);\s*if \(!user\)/);
  assert.match(route, /status: 401/);
  assert.match(route, /lookupCnpj\(/);
  assert.match(route, /cnpjResponseHeaders\(result\.status\)/);

  const field = read("app/(app)/cnpj-lookup-field.js");
  assert.match(field, /fetch\(`\/api\/cnpj\/\$\{digits\}`/, "consulta sempre pelo backend próprio");
  for (const host of ["brasilapi.com.br", "minhareceita.org", "cnpj.ws"]) {
    assert.equal(field.includes(host), false, `navegador nunca chama ${host}`);
  }
  assert.match(field, /DEBOUNCE_MS = 450/);
  assert.match(field, /planCnpjAutofill/);
  assert.match(field, /Atualizar com os dados da Receita/);
  assert.match(field, /Buscar CNPJ/);

  const clientField = read("app/(app)/clientes/client-document-field.js");
  assert.match(clientField, /allowCpf/);
  assert.match(read("app/(app)/clientes/page.js"), /<ClientDocumentField/);

  const company = read("app/(app)/conta/company-form.js");
  assert.match(company, /<CnpjLookupField/);
  assert.match(company, /name="cnpj"/);
  const actions = read("app/(app)/conta/actions.js");
  assert.match(actions, /isValidCnpj\(rawCnpj\)/);
  assert.match(actions, /erro=cnpj-em-uso/);

  for (const rel of ["app/(app)/cnpj-lookup-field.js", "app/(app)/clientes/client-document-field.js", "lib/cnpj-lookup.js"]) {
    assert.equal(read(rel).includes("dangerouslySetInnerHTML"), false, rel);
  }
  assert.equal(/\bPRAGMA\s/i.test(read("lib/cnpj-lookup.js")), false);
});
