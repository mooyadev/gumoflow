import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildHealthPayload, HEALTH_DOMAIN, HEALTH_PRODUCT, HEALTH_VERSION } from "../lib/health.js";
import { generatePixQr } from "../lib/pix.js";

test("gumo.manifest.json está válido e sincronizado com package.json (v1.20.2)", () => {
  const manifest = JSON.parse(readFileSync(new URL("../gumo.manifest.json", import.meta.url), "utf8"));
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

  assert.equal(manifest.schemaVersion, "1.0");
  assert.equal(manifest.id, "gumoflow");
  assert.equal(manifest.name, "Gumô Flow");
  assert.equal(manifest.category, "saas");
  assert.equal(manifest.visibility, "public");
  assert.equal(manifest.version, "1.20.2");
  assert.equal(pkg.version, manifest.version);
  assert.equal(manifest.status, "producao");
  assert.equal(manifest.accentHex, "#2563EB");
  assert.equal(manifest.productionUrl, "https://flow.gumovibetech.com.br");
  assert.equal(manifest.healthUrl, "https://flow.gumovibetech.com.br/api/health");
  assert.equal(manifest.repository, "mooyadev/gumoflow");
  assert.equal(manifest.supportEmail, "suporte@gumovibetech.com.br");
  assert.deepEqual(manifest.docs, {
    architecture: "docs/ARCHITECTURE.md",
    changelog: "docs/CHANGELOG.md",
    decisions: "docs/DECISIONS.md",
  });
});

test("GET /api/health retorna payload público padronizado sem dados sensíveis", () => {
  const fixedDate = new Date("2026-12-17T12:00:00.000Z");
  const payload = buildHealthPayload(fixedDate);

  assert.deepEqual(Object.keys(payload).sort(), [
    "domain",
    "product",
    "status",
    "timestamp",
    "version",
  ]);
  assert.equal(payload.status, "ok");
  assert.equal(payload.product, HEALTH_PRODUCT);
  assert.equal(payload.product, "gumoflow");
  assert.equal(payload.version, HEALTH_VERSION);
  assert.equal(payload.version, "1.20.2");
  assert.equal(payload.domain, HEALTH_DOMAIN);
  assert.equal(payload.domain, "flow.gumovibetech.com.br");
  assert.equal(payload.timestamp, "2026-12-17T12:00:00.000Z");

  // Valida que app/api/health/route.js exporta GET usando buildHealthPayload
  const routeSrc = readFileSync(new URL("../app/api/health/route.js", import.meta.url), "utf8");
  assert.match(routeSrc, /export async function GET/);
  assert.match(routeSrc, /buildHealthPayload/);
  assert.match(routeSrc, /status:\s*200/);
});

test("QR Code Pix expõe svgParts seguro e páginas não usam dangerouslySetInnerHTML", () => {
  const qr = generatePixQr({
    key: "suporte@gumovibetech.com.br",
    keyType: "email",
    name: "Gumo Flow",
    city: "Cuiaba",
    amountCents: 1500,
    txid: "PED0001",
  });

  assert.ok(qr.svgParts);
  assert.ok(qr.svgParts.viewSize > 20);
  assert.ok(qr.svgParts.pathData.startsWith("M"));
  assert.equal(qr.svgParts.darkColor, "#09090F");
  assert.equal(qr.svgParts.lightColor, "#FFFFFF");

  const publicPage = readFileSync(new URL("../app/p/[token]/page.js", import.meta.url), "utf8");
  const pixForm = readFileSync(new URL("../app/(app)/conta/pix-form.js", import.meta.url), "utf8");
  const loginClient = readFileSync(new URL("../app/login/login-client.js", import.meta.url), "utf8");

  assert.equal(publicPage.includes("dangerouslySetInnerHTML"), false);
  assert.equal(pixForm.includes("dangerouslySetInnerHTML"), false);
  assert.equal(loginClient.includes("suporte@gumovibetech.com.br"), true);
  assert.equal(loginClient.includes("gumovibetech@gmail.com"), false);
});

test("npm run build gera o Worker do OpenNext sem entrar em recursão", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.build, "node scripts/build.mjs");
  const script = readFileSync(new URL("../scripts/build.mjs", import.meta.url), "utf8");
  assert.match(script, /NEXT_PRIVATE_STANDALONE === "true"/);
  assert.match(script, /insideOpenNext \? \["next", "build"\] : \["opennextjs-cloudflare", "build"\]/);
});
