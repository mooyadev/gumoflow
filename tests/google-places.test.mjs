// Complemento Google Places API (New): trava diária de 30 consultas em D1 (só contador),
// zero cache do resultado, chave só no servidor e atribuição "Fonte: Google Maps".
// Contato da Receita (email_sugerido / telefone_sugerido) só por ação explícita.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import {
  GOOGLE_PLACES_ATTRIBUTION,
  GOOGLE_PLACES_DAILY_LIMIT,
  GOOGLE_PLACES_FIELD_MASK,
  GOOGLE_PLACES_QUOTA_TABLE,
  GOOGLE_PLACES_TEXT_SEARCH_URL,
  buildPlacesQuery,
  normalizePlace,
  placesDayKey,
  placesResponseHeaders,
  readPlacesQuota,
  reservePlacesQuota,
  searchPlacesPhone,
} from "../lib/google-places.js";
import { normalizeBrasilApi, normalizeCnpjWs } from "../lib/cnpj-lookup.js";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

function createD1() {
  const sqlite = new DatabaseSync(":memory:");
  const executed = [];
  function makeStatement(sql, params = []) {
    return {
      bind(...args) {
        return makeStatement(sql, args);
      },
      async first() {
        executed.push(sql);
        return sqlite.prepare(sql).get(...params) ?? null;
      },
      async all() {
        executed.push(sql);
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        executed.push(sql);
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }
  return { prepare: (sql) => makeStatement(sql), sqlite, executed };
}

const COMPANY = {
  razao_social: "EMPRESA EXEMPLO LTDA",
  nome_fantasia: "EXEMPLO",
  cidade: "CUIABA",
  uf: "MT",
};

const PLACE = {
  displayName: { text: "Exemplo Tecnologia", languageCode: "pt-BR" },
  formattedAddress: "Av. Getúlio Vargas, 1000 - Centro Norte, Cuiabá - MT, 78005-000, Brasil",
  nationalPhoneNumber: "(65) 3322-1100",
  internationalPhoneNumber: "+55 65 3322-1100",
  websiteUri: "https://exemplo.com.br/",
  googleMapsUri: "https://maps.google.com/?cid=123",
};

function placesFetch(body = { places: [PLACE] }, status = 200) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return { impl, calls };
}

const NOW = Date.UTC(2026, 11, 21, 15, 0, 0);

test("Receita: email_sugerido e telefone_sugerido nos 3 formatos de provedor", () => {
  const a = normalizeBrasilApi(
    { cnpj: "11222333000181", razao_social: "X LTDA", email: "Contador@Escritorio.com.br", ddd_telefone_1: "6533221100" },
    "11222333000181"
  );
  assert.equal(a.email_sugerido, "contador@escritorio.com.br");
  assert.equal(a.telefone_sugerido, "(65) 3322-1100");
  assert.equal(a.email, a.email_sugerido, "campos antigos preservados");

  const c = normalizeCnpjWs(
    { razao_social: "X LTDA", estabelecimento: { email: null, ddd1: "65", telefone1: "999887766" } },
    "11222333000181"
  );
  assert.equal(c.email_sugerido, "");
  assert.equal(c.telefone_sugerido, "(65) 99988-7766");
});

test("Places: texto de busca vem só dos dados públicos da Receita", () => {
  assert.equal(buildPlacesQuery(COMPANY), "EXEMPLO, CUIABA MT");
  assert.equal(buildPlacesQuery({ razao_social: "ACME LTDA" }), "ACME LTDA");
  assert.equal(buildPlacesQuery({}), "");
});

test("Places: dia da trava no fuso de Brasília", () => {
  assert.equal(placesDayKey(Date.UTC(2026, 11, 22, 2, 0, 0)), "2026-12-21", "23h em Brasília ainda é dia 21");
  assert.equal(placesDayKey(Date.UTC(2026, 11, 22, 3, 30, 0)), "2026-12-22");
});

test("Places: trava rígida de 30/dia em D1 — 31ª consulta bloqueada, vira no dia seguinte", async () => {
  assert.equal(GOOGLE_PLACES_DAILY_LIMIT, 30);
  assert.ok(GOOGLE_PLACES_DAILY_LIMIT * 31 <= 1000, "cabe na cota gratuita mensal");
  const db = createD1();
  for (let i = 1; i <= 30; i += 1) {
    const q = await reservePlacesQuota(db, { nowMs: NOW });
    assert.equal(q.allowed, true, `consulta ${i}`);
    assert.equal(q.used, i);
  }
  const blocked = await reservePlacesQuota(db, { nowMs: NOW });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.deepEqual(await readPlacesQuota(db, { nowMs: NOW }), { used: 30, limit: 30, remaining: 0 });

  const tomorrow = await reservePlacesQuota(db, { nowMs: NOW + 24 * 60 * 60 * 1000 });
  assert.equal(tomorrow.allowed, true);
  assert.equal(tomorrow.used, 1);
  const rows = db.sqlite.prepare(`SELECT * FROM ${GOOGLE_PLACES_QUOTA_TABLE}`).all();
  assert.equal(rows.length, 1, "dias antigos limpos");
});

test("Places: sem D1 ou sem chave → não chama o Google (fail-closed)", async () => {
  const f = placesFetch();
  const noKey = await searchPlacesPhone(COMPANY, { apiKey: "", db: createD1(), fetchImpl: f.impl, nowMs: NOW });
  assert.equal(noKey.status, 503);
  assert.equal(noKey.body.code, "PLACES_NOT_CONFIGURED");
  const noDb = await searchPlacesPhone(COMPANY, { apiKey: "k", db: null, fetchImpl: f.impl, nowMs: NOW });
  assert.equal(noDb.status, 503);
  assert.equal(noDb.body.code, "PLACES_QUOTA_UNAVAILABLE");
  assert.equal(f.calls.length, 0);
});

test("Places: Text Search (New) com FieldMask mínimo, chave em header e resultado normalizado", async () => {
  const db = createD1();
  const f = placesFetch();
  const res = await searchPlacesPhone(COMPANY, { apiKey: "chave-secreta", db, fetchImpl: f.impl, nowMs: NOW });
  assert.equal(res.status, 200);
  assert.equal(f.calls.length, 1);
  const { url, init } = f.calls[0];
  assert.equal(url, GOOGLE_PLACES_TEXT_SEARCH_URL);
  assert.equal(init.method, "POST");
  assert.equal(init.headers["X-Goog-Api-Key"], "chave-secreta");
  assert.equal(init.headers["X-Goog-FieldMask"], GOOGLE_PLACES_FIELD_MASK);
  assert.equal(url.includes("chave-secreta"), false, "chave nunca na URL");
  assert.deepEqual(JSON.parse(init.body), {
    textQuery: "EXEMPLO, CUIABA MT",
    languageCode: "pt-BR",
    regionCode: "BR",
    pageSize: 1,
  });
  assert.equal(res.body.attribution, GOOGLE_PLACES_ATTRIBUTION);
  assert.equal(GOOGLE_PLACES_ATTRIBUTION, "Fonte: Google Maps");
  assert.equal(res.body.data.telefone, "(65) 3322-1100");
  assert.equal(res.body.data.nome, "Exemplo Tecnologia");
  assert.deepEqual(res.body.quota, { used: 1, limit: 30, remaining: 29 });
});

test("Places (ToS): nada do resultado é gravado no D1 — só (dia, contador)", async () => {
  const db = createD1();
  await searchPlacesPhone(COMPANY, { apiKey: "k", db, fetchImpl: placesFetch().impl, nowMs: NOW });
  const tables = db.sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all();
  assert.deepEqual(tables.map((t) => t.name), [GOOGLE_PLACES_QUOTA_TABLE]);
  assert.match(tables[0].sql, /day_key TEXT PRIMARY KEY,\s*count INTEGER/);
  const dump = JSON.stringify(db.sqlite.prepare(`SELECT * FROM ${GOOGLE_PLACES_QUOTA_TABLE}`).all());
  for (const leaked of ["3322", "Exemplo Tecnologia", "Getúlio", "exemplo.com.br", "maps.google"]) {
    assert.equal(dump.includes(leaked), false, `não persiste ${leaked}`);
  }
  assert.equal(
    db.executed.some((sql) => /INSERT|UPDATE/i.test(sql) && !sql.includes(GOOGLE_PLACES_QUOTA_TABLE)),
    false
  );
  assert.equal(placesResponseHeaders()["Cache-Control"], "no-store, max-age=0");

  const lib = read("lib/google-places.js");
  assert.equal(/caches\.|\.put\(|KV|sharedCnpjCache/.test(lib.replace(/\/\*[\s\S]*?\*\//g, "")), false, "sem Cache API/KV");
});

test("Places: limite atingido → 429 sem chamar o Google; erro do Google também consome a vaga", async () => {
  const db = createD1();
  const failing = placesFetch({ error: { code: 500 } }, 500);
  const err = await searchPlacesPhone(COMPANY, { apiKey: "k", db, fetchImpl: failing.impl, nowMs: NOW, limit: 2 });
  assert.equal(err.status, 503);
  const ok = await searchPlacesPhone(COMPANY, { apiKey: "k", db, fetchImpl: placesFetch().impl, nowMs: NOW, limit: 2 });
  assert.equal(ok.status, 200);
  const f = placesFetch();
  const blocked = await searchPlacesPhone(COMPANY, { apiKey: "k", db, fetchImpl: f.impl, nowMs: NOW, limit: 2 });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, "PLACES_DAILY_LIMIT");
  assert.equal(f.calls.length, 0);
});

test("Places: sem resultado → data null; links só http(s)", async () => {
  const res = await searchPlacesPhone(COMPANY, { apiKey: "k", db: createD1(), fetchImpl: placesFetch({}).impl, nowMs: NOW });
  assert.equal(res.status, 200);
  assert.equal(res.body.data, null);
  const p = normalizePlace({ ...PLACE, websiteUri: "javascript:alert(1)", googleMapsUri: "http://x" });
  assert.equal(p.site, "");
  assert.equal(p.google_maps_uri, "");
});

test("Flow: rota POST autenticada, UI sob demanda com atribuição e aviso do contador", () => {
  const route = read("app/api/cnpj/[cnpj]/google-places/route.js");
  assert.match(route, /export async function POST/);
  assert.match(route, /const user = await getUser\(\);\s*if \(!user\)/);
  assert.match(route, /GOOGLE_PLACES_API_KEY/);
  assert.match(route, /placesResponseHeaders\(\)/);
  assert.equal(/export async function GET/.test(route), false);

  const field = read("app/(app)/cnpj-lookup-field.js");
  assert.equal(field.includes("GOOGLE_PLACES_API_KEY"), false, "chave nunca no frontend");
  assert.equal(field.includes("places.googleapis.com"), false, "navegador nunca chama o Google");
  assert.match(field, /Buscar telefone comercial \(Google Maps\)/);
  assert.match(field, /Dados da Receita — confirme se não é o contato do contador\./);
  assert.match(field, /Usar este contato/);
  assert.match(field, /places\.attribution/);
  assert.match(field, /fetch\(`\/api\/cnpj\/\$\{digits\}\/google-places`/);
  assert.equal(/localStorage|sessionStorage|indexedDB/.test(field), false, "resultado do Places só em memória");
  for (const rel of ["app/(app)/cnpj-lookup-field.js", "lib/google-places.js", "app/api/cnpj/[cnpj]/google-places/route.js"]) {
    assert.equal(read(rel).includes("dangerouslySetInnerHTML"), false, rel);
  }

  const clientField = read("app/(app)/clientes/client-document-field.js");
  assert.match(clientField, /contactFields=\{\{ phone: "phone" \}\}/);
  assert.match(clientField, /googlePlaces\n/);
  assert.equal(/phone: data\.telefone/.test(clientField), false, "telefone da Receita não é autopreenchido");
});
