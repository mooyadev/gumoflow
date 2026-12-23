import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const globals = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const panel = readFileSync(new URL("../app/(app)/app-upgrade.css", import.meta.url), "utf8");

test("tamanho de campo de texto no celular não atinge rádio nem caixa de seleção", () => {
  assert.match(
    globals,
    /input:where\(:not\(\[type="radio"\], \[type="checkbox"\]\)\),\s*select \{\s*height: 44px;\s*font-size: 16px;/,
  );
  assert.match(globals, /input:where\(\[type="radio"\], \[type="checkbox"\]\) \{[^}]*width: 18px;/);
});

test("campos do painel têm 16px no celular, sem zoom automático do iPhone", () => {
  assert.match(
    panel,
    /\.gf-app-v2 :is\(input:not\(\[type="radio"\], \[type="checkbox"\]\), select, textarea\) \{\s*font-size: 16px;/,
  );
});
