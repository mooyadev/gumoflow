// Foto do produto com IA (v1.16.0): saneamento de texto, sugestões sem sobrescrever,
// retry 503/429, cota mensal da empresa (ai_monthly_limit) e armazenamento R2 / D1.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema } from "../lib/db.js";
import {
  callGeminiGenerateContent,
  extractProductMetadata,
  normalizeExtraction,
  normalizeUnit,
  planSuggestions,
  sanitizeSuggestionText,
  standardizeProductPhoto,
  validateAiUpload,
} from "../lib/product-ai.js";
import { runPhotoAiSteps, stepsToRun } from "../lib/product-ai-steps.js";
import {
  deleteProductPhoto,
  getPhotoBucket,
  loadProductPhoto,
  loadProductPhotos,
  photoObjectKey,
  storeProductPhoto,
  validateStoredPhoto,
} from "../lib/product-photo-store.js";

function createD1(sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })) {
  const norm = (v) => (typeof v === "boolean" ? Number(v) : v instanceof ArrayBuffer ? Buffer.from(v) : v);
  function prepare(sql) {
    let params = [];
    const stmt = {
      bind(...values) {
        params = values.map(norm);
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
        const info = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes) } };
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
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s.runSync());
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const run = (db, sql, ...params) => db.sqlite.prepare(sql).run(...params);
const one = (db, sql, ...params) => db.sqlite.prepare(sql).get(...params);

async function freshDb() {
  const db = createD1();
  await ensureSchema(db, {});
  return db;
}

function seedCompany(db, email = "dono@foto.com.br", limit = null) {
  const userId = Number(run(db, "INSERT INTO users (name, email, password_hash) VALUES ('Dono', ?, 'h')", email).lastInsertRowid);
  const companyId = Number(
    run(db, "INSERT INTO companies (user_id, name, ai_monthly_limit) VALUES (?, 'Loja', ?)", userId, limit).lastInsertRowid,
  );
  const productId = Number(
    run(db, "INSERT INTO products (company_id, name, code) VALUES (?, 'Item', ?)", companyId, `C-${email}`).lastInsertRowid,
  );
  return { userId, companyId, productId, email };
}

function fakeBucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, data, options) {
      objects.set(key, { data: new Uint8Array(data), options });
    },
    async get(key) {
      const object = objects.get(key);
      return object ? { arrayBuffer: async () => object.data.slice().buffer } : null;
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

const IMAGE_OK = {
  candidates: [{ content: { parts: [{ text: "ok" }, { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }] } }],
};
const TEXT_OK = (obj) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
const ENV = { GEMINI_API_KEY: "chave-teste", GUMO_IA_MONTHLY_LIMIT: "50" };
const noSleep = async () => {};
const PHOTO = new Uint8Array([255, 216, 255, 224, 1, 2, 3, 4]);

// ---------------------------------------------------------------------------
// Texto e sugestões
// ---------------------------------------------------------------------------
test("sugestões: Markdown da IA vira texto limpo (nunca cru na tela)", () => {
  assert.equal(sanitizeSuggestionText("**Lanterna** _LED_ `300 lm`"), "Lanterna LED 300 lm");
  assert.equal(sanitizeSuggestionText("## Título\n- item um\n- item dois"), "Título item um item dois");
  assert.equal(sanitizeSuggestionText("[Site](javascript:alert(1)) <b>forte</b>"), "Site forte");
  assert.equal(sanitizeSuggestionText("```json\n{x}\n```"), "{x}");
  assert.equal(sanitizeSuggestionText("a".repeat(20), 10).length, 10);
  assert.equal(sanitizeSuggestionText(null), "");
});

test("extração: JSON com cercas, unidade normalizada, características únicas e limitadas", () => {
  const raw = "```json\n" + JSON.stringify({
    nome: "**Lanterna LED 300 lm**",
    descricao: "Lanterna recarregável.\n\n- 3 modos",
    marca: "Gumô",
    unidade: "Unidade",
    caracteristicas: ["300 lúmens", "300 Lúmens", "**Bateria 18650**", "", "IPX4", "a", "b", "c", "d"],
    confianca: "alta",
  }) + "\n```";
  assert.deepEqual(normalizeExtraction(raw), {
    name: "Lanterna LED 300 lm",
    descricao: "Lanterna recarregável. 3 modos",
    marca: "Gumô",
    unit: "un",
    caracteristicas: ["300 lúmens", "Bateria 18650", "IPX4", "a", "b", "c"],
    confianca: "alta",
  });
  assert.equal(normalizeUnit("Litros"), "l");
  assert.equal(normalizeUnit("CAIXA"), "cx");
  assert.equal(normalizeUnit("pc."), "un");
  assert.equal(normalizeUnit("galão"), "");
  assert.equal(normalizeExtraction("não é json"), null);
});

test("sugestões: preenche só o vazio; campo preenchido pede confirmação; igual é ignorado", () => {
  const plan = planSuggestions(
    { name: "Lanterna antiga", descricao: "", marca: "gumô", unit: "un", caracteristicas: "" },
    { name: "Lanterna LED", descricao: "Recarregável", marca: "Gumô", unit: "cx", caracteristicas: ["IPX4", "300 lm"] },
  );
  assert.deepEqual(
    plan.map((p) => [p.field, p.action]),
    [
      ["name", "confirm"],
      ["descricao", "fill"],
      ["marca", "same"],
      ["unit", "fill"],
      ["caracteristicas", "fill"],
    ],
  );
  assert.equal(plan.find((p) => p.field === "caracteristicas").value, "IPX4\n300 lm");
  assert.equal(plan.find((p) => p.field === "name").current, "Lanterna antiga");
  // Sugestão vazia nunca apaga nada.
  assert.deepEqual(planSuggestions({ name: "X" }, { name: "", marca: "" }), []);
});

test("uploads: tipos e tamanhos aceitos", () => {
  assert.equal(validateAiUpload({ type: "image/webp", size: 10 }).ok, true);
  assert.equal(validateAiUpload({ type: "image/gif", size: 10 }).ok, false);
  assert.equal(validateAiUpload({ type: "image/jpeg", size: 5_000_000 }).ok, false);
  assert.equal(validateStoredPhoto({ mime: "image/jpeg", size: 900_000 }).ok, true);
  assert.equal(validateStoredPhoto({ mime: "image/webp", size: 1000 }).ok, false, "PDF não embute WebP");
  assert.equal(validateStoredPhoto({ mime: "image/png", size: 960_000 }).ok, false);
});

// ---------------------------------------------------------------------------
// Retry 503/429
// ---------------------------------------------------------------------------
test("Gemini: 503 depois 200 → sucesso com 1 retry automático", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return calls.length === 1 ? jsonResponse(503, {}) : jsonResponse(200, IMAGE_OK);
  };
  const result = await callGeminiGenerateContent({ apiKey: "k", model: "m", body: { a: 1 }, fetchImpl, sleepImpl: noSleep });
  assert.equal(result.ok, true);
  assert.equal(result.retried, true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /models\/m:generateContent$/);
});

test("Gemini: 429 duas vezes → erro amigável, retryable, sem texto técnico", async () => {
  let calls = 0;
  const result = await callGeminiGenerateContent({
    apiKey: "k",
    model: "m",
    body: {},
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(429, { error: { message: "RESOURCE_EXHAUSTED" } });
    },
    sleepImpl: noSleep,
  });
  assert.equal(calls, 2);
  assert.deepEqual(
    { ok: result.ok, status: result.status, code: result.code, retryable: result.retryable },
    { ok: false, status: 503, code: "transient", retryable: true },
  );
  assert.match(result.error, /Tentar novamente/);
  assert.doesNotMatch(result.error, /RESOURCE_EXHAUSTED/);

  const network = await callGeminiGenerateContent({
    apiKey: "k",
    model: "m",
    body: {},
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
    sleepImpl: noSleep,
  });
  assert.equal(network.code, "transient");
  const bad = await callGeminiGenerateContent({ apiKey: "k", model: "m", body: {}, fetchImpl: async () => jsonResponse(400, {}), sleepImpl: noSleep });
  assert.deepEqual([bad.status, bad.code, bad.retryable], [502, "ai_error", true]);
});

// ---------------------------------------------------------------------------
// Diagnóstico do provedor: log estruturado e códigos distintos (v1.20.2)
// ---------------------------------------------------------------------------
const quota429 = (quotaId, message = "You exceeded your current quota, please check your plan and billing details.") => ({
  error: {
    code: 429,
    status: "RESOURCE_EXHAUSTED",
    message,
    details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId }] }],
  },
});

async function callLogged(t, fetchImpl, apiKey = "chave-secreta-123") {
  const spy = t.mock.method(console, "error", () => {});
  const result = await callGeminiGenerateContent({
    apiKey,
    model: "modelo-x",
    body: { inlineData: { data: "FOTOBASE64" } },
    fetchImpl,
    sleepImpl: noSleep,
  });
  const lines = spy.mock.calls.map((c) => c.arguments[0]);
  spy.mock.restore();
  return { result, lines, logs: lines.map((l) => JSON.parse(l)) };
}

test("Gemini: cota do provedor e modelo indisponível não se confundem com sobrecarga", async (t) => {
  const cases = [
    [429, quota429("GenerateRequestsPerDayPerProjectPerModel-FreeTier"), "provider_quota", false, 2],
    [429, quota429("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "Quota exceeded, limit: 0, model: x"), "provider_quota", false, 2],
    [429, { error: { message: "You exceeded your current quota, please check your plan and billing details." } }, "provider_quota", false, 2],
    [429, quota429("GenerateRequestsPerMinutePerProjectPerModel"), "transient", true, 2],
    [404, { error: { status: "NOT_FOUND", message: "models/modelo-x is not found" } }, "model_unavailable", false, 1],
    [503, { error: { status: "UNAVAILABLE", message: "The model is overloaded." } }, "transient", true, 2],
    [500, {}, "transient", true, 2],
  ];
  for (const [status, body, code, retryable, attempts] of cases) {
    const { result, logs } = await callLogged(t, async () => jsonResponse(status, body));
    assert.deepEqual([result.status, result.code, result.retryable], [503, code, retryable], `${status} → ${code}`);
    assert.equal(logs.length, attempts);
    assert.doesNotMatch(result.error, /quota exceeded|RESOURCE_EXHAUSTED|modelo-x|not found/i);
  }
});

test("Gemini: log traz modelo, status e motivo do provedor em cada tentativa", async (t) => {
  const { logs } = await callLogged(t, async () => jsonResponse(429, quota429("RequestsPerDay")));
  assert.equal(logs[1].event, "gemini_generate_content_error");
  assert.equal(logs[1].model, "modelo-x");
  assert.equal(logs[1].upstreamStatus, 429);
  assert.equal(logs[1].upstreamCode, "RESOURCE_EXHAUSTED");
  assert.match(logs[1].upstreamMessage, /exceeded your current quota/);
  assert.deepEqual(logs[1].quotaIds, ["RequestsPerDay"]);
  assert.deepEqual(logs.map((l) => [l.attempt, l.willRetry]), [[1, true], [2, false]]);

  const html = await callLogged(t, async () => ({ ok: false, status: 503, text: async () => "<html>Service Unavailable</html>" }));
  assert.match(html.logs[0].upstreamMessage, /Service Unavailable/);

  const network = await callLogged(t, async () => {
    throw new TypeError("fetch failed");
  });
  assert.deepEqual([network.logs[0].upstreamStatus, network.logs[0].upstreamCode], [null, "TypeError"]);
});

test("Gemini: log nunca leva chave de API nem imagem base64", async (t) => {
  const googleKey = `AIza${"b".repeat(35)}`;
  const base64 = "iVBORw0KGgo/+A".repeat(40);
  const message = `Consumer 'api_key:${googleKey}' chave-secreta-123 inválida: ${base64}`;
  const { lines, logs } = await callLogged(t, async () => jsonResponse(403, { error: { message } }));
  for (const secret of [googleKey, "chave-secreta-123", "iVBORw0KGgo", "FOTOBASE64"]) assert.ok(!lines[0].includes(secret), secret);
  assert.ok(logs[0].upstreamMessage.length <= 500);

  const thrown = await callLogged(t, async () => {
    throw new Error("falha com chave-secreta-123");
  });
  assert.ok(!thrown.lines[0].includes("chave-secreta-123"));
});

test("GEMINI_IMAGE_MODEL troca o modelo da padronização", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  let url = "";
  const result = await standardizeProductPhoto(db, {
    companyId: s.companyId,
    userEmail: s.email,
    bytes: PHOTO,
    mime: "image/jpeg",
    env: ENV,
    modelEnv: { GEMINI_IMAGE_MODEL: "outro-modelo-image" },
    fetchImpl: async (target) => {
      url = target;
      return jsonResponse(200, IMAGE_OK);
    },
  });
  assert.equal(result.ok, true);
  assert.match(url, /models\/outro-modelo-image:generateContent$/);
});

// ---------------------------------------------------------------------------
// Etapas independentes na tela: "Removendo fundo" falhar não trava "Lendo embalagem"
// ---------------------------------------------------------------------------
async function runSteps(steps, handlers) {
  const status = {};
  const failures = {};
  const ran = [];
  const wrap = (key) => async () => {
    ran.push(key);
    return handlers[key]();
  };
  await runPhotoAiSteps(steps, {
    handlers: { fundo: wrap("fundo"), embalagem: wrap("embalagem") },
    onStatus: (key, value) => (status[key] = value),
    onFailure: (key, failure) => (failures[key] = failure),
  });
  return { status, failures, ran };
}

test("etapas: fundo falhou → embalagem segue; nenhuma fica pendente", async () => {
  for (const [code, retryable] of [["transient", true], ["provider_quota", false], ["model_unavailable", false]]) {
    const out = await runSteps(["fundo", "embalagem"], {
      fundo: async () => ({ ok: false, code, retryable, error: "x" }),
      embalagem: async () => ({ ok: true }),
    });
    assert.deepEqual(out.status, { fundo: "error", embalagem: "done" }, code);
    assert.equal(out.failures.fundo.retryable, retryable);
  }
  const thrown = await runSteps(["fundo", "embalagem"], {
    fundo: async () => {
      throw new Error("canvas");
    },
    embalagem: async () => ({ ok: false, code: "transient", retryable: true, error: "y" }),
  });
  assert.deepEqual(thrown.status, { fundo: "error", embalagem: "error" });
  assert.equal(thrown.failures.fundo.retryable, true);
  assert.equal(thrown.failures.embalagem.error, "y");
});

test("etapas: cota da empresa, IA desligada ou sessão expirada encerram sem repetir a mesma recusa", async () => {
  for (const code of ["quota", "disabled", "not_configured", undefined]) {
    const out = await runSteps(["fundo", "embalagem"], {
      fundo: async () => ({ ok: false, code, retryable: false, error: "x" }),
      embalagem: async () => assert.fail("não deveria ler"),
    });
    assert.deepEqual(out.status, { fundo: "error", embalagem: "skipped" });
    assert.deepEqual(out.ran, ["fundo"]);
  }
});

test("etapas: tentar o fundo de novo não relê (nem cobra) embalagem já tratada", () => {
  assert.deepEqual(stepsToRun("fundo", {}), ["fundo", "embalagem"]);
  assert.deepEqual(stepsToRun("fundo", { fundo: "error", embalagem: "skipped" }), ["fundo", "embalagem"]);
  assert.deepEqual(stepsToRun("fundo", { fundo: "error", embalagem: "done" }), ["fundo"]);
  assert.deepEqual(stepsToRun("fundo", { fundo: "error", embalagem: "error" }), ["fundo"]);
  assert.deepEqual(stepsToRun("embalagem", { fundo: "error", embalagem: "error" }), ["embalagem"]);
});

// ---------------------------------------------------------------------------
// Cota da empresa (ai_monthly_limit)
// ---------------------------------------------------------------------------
test("padronizar: conta 1 uso na empresa; cota esgotada bloqueia sem chamar a IA", async () => {
  const db = await freshDb();
  const s = seedCompany(db, "dono@foto.com.br", 2);
  let calls = 0;
  const fetchImpl = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(init.body);
    assert.deepEqual(body.generationConfig.imageConfig, { aspectRatio: "1:1" });
    assert.match(body.contents[0].parts[0].text, /#FFFFFF/);
    return jsonResponse(200, IMAGE_OK);
  };
  const args = { companyId: s.companyId, userEmail: s.email, bytes: PHOTO, mime: "image/jpeg", env: ENV, fetchImpl, sleepImpl: noSleep };

  const first = await standardizeProductPhoto(db, args);
  assert.equal(first.ok, true);
  assert.match(first.image, /^data:image\/png;base64,/);
  const log = one(db, "SELECT company_id, model, user_email FROM ai_usage_logs");
  assert.deepEqual({ ...log }, { company_id: s.companyId, model: "foto:gemini-2.5-flash-image", user_email: s.email });

  const read = await extractProductMetadata(db, {
    ...args,
    fetchImpl: async () => jsonResponse(200, TEXT_OK({ nome: "Caixa", descricao: "", marca: "", unidade: "cx", caracteristicas: [] })),
  });
  assert.equal(read.ok, true);
  assert.deepEqual(read.suggestions.name, "Caixa");
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM ai_usage_logs WHERE company_id = ?", s.companyId).n, 2);

  // Limite da empresa = 2: a terceira chamada é recusada antes de gastar.
  const blocked = await standardizeProductPhoto(db, args);
  assert.deepEqual([blocked.ok, blocked.status, blocked.code, blocked.retryable], [false, 429, "quota", false]);
  assert.match(blocked.error, /2\/2/);
  assert.equal(calls, 1);

  // Outra empresa (mesmo e-mail não) segue com a própria cota.
  const other = seedCompany(db, "outra@foto.com.br", 5);
  const ok = await standardizeProductPhoto(db, { ...args, companyId: other.companyId, userEmail: other.email });
  assert.equal(ok.ok, true);
});

test("falha transitória não conta uso; IA desligada ou sem chave não chama a API", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const args = { companyId: s.companyId, userEmail: s.email, bytes: PHOTO, mime: "image/jpeg", sleepImpl: noSleep };
  const failed = await standardizeProductPhoto(db, { ...args, env: ENV, fetchImpl: async () => jsonResponse(503, {}) });
  assert.deepEqual([failed.ok, failed.code, failed.retryable], [false, "transient", true]);
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM ai_usage_logs").n, 0);

  const never = async () => assert.fail("não deveria chamar a IA");
  const off = await standardizeProductPhoto(db, { ...args, env: { ...ENV, GUMO_IA_ENABLED: "false" }, fetchImpl: never });
  assert.deepEqual([off.status, off.code], [403, "disabled"]);
  assert.doesNotMatch(off.error, /\*\*|`/);
  const noKey = await extractProductMetadata(db, { ...args, env: {}, fetchImpl: never });
  assert.deepEqual([noKey.status, noKey.code, noKey.retryable], [503, "not_configured", false]);

  const noImage = await standardizeProductPhoto(db, { ...args, env: ENV, fetchImpl: async () => jsonResponse(200, TEXT_OK({})) });
  assert.deepEqual([noImage.status, noImage.code], [422, "no_image"]);
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM ai_usage_logs").n, 0);
});

// ---------------------------------------------------------------------------
// Armazenamento (R2 com fallback D1) e migração v11
// ---------------------------------------------------------------------------
test("migração v11: colunas novas em products e product_images", async () => {
  const db = await freshDb();
  const products = String(one(db, "SELECT sql FROM sqlite_master WHERE name = 'products'").sql);
  assert.match(products, /\bdescricao TEXT/);
  assert.match(products, /\bcaracteristicas TEXT/);
  const images = String(one(db, "SELECT sql FROM sqlite_master WHERE name = 'product_images'").sql);
  for (const column of ["r2_key TEXT", "content_hash TEXT", "size_bytes INTEGER"]) assert.match(images, new RegExp(`\\b${column}`));
});

test("sem binding R2: foto fica no D1 (como antes) e é lida de volta", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  assert.equal(getPhotoBucket({}), null);
  const stored = await storeProductPhoto({ db, companyId: s.companyId, productId: s.productId, bytes: PHOTO, mime: "image/jpeg" });
  assert.equal(stored.storage, "d1");
  const row = one(db, "SELECT r2_key, size_bytes, length(bytes) AS len, content_hash FROM product_images");
  assert.deepEqual([row.r2_key, row.size_bytes, row.len], [null, PHOTO.length, PHOTO.length]);
  const loaded = await loadProductPhoto({ db, companyId: s.companyId, productId: s.productId });
  assert.deepEqual([...loaded.bytes], [...PHOTO]);
  assert.equal(loaded.hash, row.content_hash);
});

test("com R2: bytes no bucket (chave por conteúdo, cache imutável), D1 só com metadados; troca apaga a antiga", async () => {
  const db = await freshDb();
  const s = seedCompany(db);
  const bucket = fakeBucket();
  assert.equal(getPhotoBucket({ PRODUCT_PHOTOS: bucket }), bucket);

  const first = await storeProductPhoto({ db, bucket, companyId: s.companyId, productId: s.productId, bytes: PHOTO, mime: "image/jpeg" });
  assert.equal(first.storage, "r2");
  assert.equal(first.key, photoObjectKey({ companyId: s.companyId, productId: s.productId, hash: first.hash, mime: "image/jpeg" }));
  assert.match(first.key, new RegExp(`^empresas/${s.companyId}/produtos/${s.productId}/[0-9a-f]{32}\\.jpg$`));
  assert.equal(bucket.objects.get(first.key).options.httpMetadata.cacheControl, "private, max-age=31536000, immutable");
  assert.equal(one(db, "SELECT length(bytes) AS len FROM product_images").len, 0);

  const loaded = await loadProductPhoto({ db, bucket, companyId: s.companyId, productId: s.productId });
  assert.deepEqual([...loaded.bytes], [...PHOTO]);

  const next = new Uint8Array([137, 80, 78, 71, 9, 9]);
  const second = await storeProductPhoto({ db, bucket, companyId: s.companyId, productId: s.productId, bytes: next, mime: "image/png" });
  assert.notEqual(second.key, first.key);
  assert.deepEqual([...bucket.objects.keys()], [second.key]);

  const map = await loadProductPhotos({ db, bucket, companyId: s.companyId, productIds: [s.productId, 999] });
  assert.deepEqual([...map.get(s.productId).bytes], [...next]);
  assert.equal(map.get(s.productId).type, "image/png");

  assert.deepEqual(await deleteProductPhoto({ db, bucket, companyId: s.companyId, productId: s.productId }), { ok: true });
  assert.equal(bucket.objects.size, 0);
  assert.equal(one(db, "SELECT COUNT(*) AS n FROM product_images").n, 0);
});

test("isolamento: outra empresa não grava, não lê e não apaga a foto", async () => {
  const db = await freshDb();
  const a = seedCompany(db, "a@foto.com.br");
  const b = seedCompany(db, "b@foto.com.br");
  const bucket = fakeBucket();
  await storeProductPhoto({ db, bucket, companyId: a.companyId, productId: a.productId, bytes: PHOTO, mime: "image/jpeg" });

  assert.deepEqual(
    await storeProductPhoto({ db, bucket, companyId: b.companyId, productId: a.productId, bytes: PHOTO, mime: "image/jpeg" }),
    { ok: false, reason: "not_found" },
  );
  assert.equal(await loadProductPhoto({ db, bucket, companyId: b.companyId, productId: a.productId }), null);
  assert.equal((await loadProductPhotos({ db, bucket, companyId: b.companyId, productIds: [a.productId] })).size, 0);
  assert.deepEqual(await deleteProductPhoto({ db, bucket, companyId: b.companyId, productId: a.productId }), {
    ok: false,
    reason: "not_found",
  });
  assert.equal(bucket.objects.size, 1);
});
