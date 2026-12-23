import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyCompanyThemePreview,
  DEFAULT_THEME_ACCENT,
  DEFAULT_THEME_MODE,
  normalizeThemeAccent,
  normalizeThemeMode,
  resolveCompanyTheme,
  resolveEffectiveThemeMode,
  THEME_ACCENTS,
  THEME_MODES,
  THEME_PRESETS,
} from "../lib/themes.js";

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test("normalizeThemeMode accepts light/dark case-insensitively and falls back to light", () => {
  assert.equal(normalizeThemeMode("light"), "light");
  assert.equal(normalizeThemeMode("dark"), "dark");
  assert.equal(normalizeThemeMode("  DARK "), "dark");
  assert.equal(normalizeThemeMode("LIGHT"), "light");
  assert.equal(normalizeThemeMode("sepia"), DEFAULT_THEME_MODE);
  assert.equal(normalizeThemeMode(""), DEFAULT_THEME_MODE);
  assert.equal(normalizeThemeMode(null), DEFAULT_THEME_MODE);
  assert.equal(normalizeThemeMode(undefined), DEFAULT_THEME_MODE);
});

test("normalizeThemeAccent accepts all 6 curated accents and falls back to blue", () => {
  for (const id of ["blue", "red", "emerald", "violet", "amber", "slate"]) {
    assert.equal(normalizeThemeAccent(id), id);
    assert.equal(normalizeThemeAccent(` ${id.toUpperCase()} `), id);
  }
  assert.equal(normalizeThemeAccent("pink"), DEFAULT_THEME_ACCENT);
  assert.equal(normalizeThemeAccent(""), DEFAULT_THEME_ACCENT);
  assert.equal(normalizeThemeAccent(null), DEFAULT_THEME_ACCENT);
});

test("resolveCompanyTheme resolves snake_case, camelCase, and null company safely", () => {
  const fromDb = resolveCompanyTheme({ theme_mode: "dark", theme_accent: "red" });
  assert.equal(fromDb.mode, "dark");
  assert.equal(fromDb.accent, "red");
  assert.equal(fromDb.preset?.label, "Escuro Rubi");

  const fromCamel = resolveCompanyTheme({ themeMode: "light", themeAccent: "slate" });
  assert.equal(fromCamel.mode, "light");
  assert.equal(fromCamel.accent, "slate");
  assert.equal(fromCamel.preset?.label, "Claro Grafite");

  const customCombo = resolveCompanyTheme({ theme_mode: "dark", theme_accent: "violet" });
  assert.equal(customCombo.mode, "dark");
  assert.equal(customCombo.accent, "violet");
  assert.equal(customCombo.preset, null);
  assert.equal(customCombo.accentMeta.label, "Roxo Índigo");

  const fallback = resolveCompanyTheme(null);
  assert.equal(fallback.mode, "light");
  assert.equal(fallback.accent, "blue");
  assert.equal(fallback.preset?.label, "Flow Claro");
});

test("THEME_ACCENTS exposes exactly 6 curated accents with WCAG AA contrast (>= 4.5:1) in both modes", () => {
  assert.equal(THEME_ACCENTS.length, 6);
  const modeById = Object.fromEntries(THEME_MODES.map((m) => [m.id, m]));

  for (const accent of THEME_ACCENTS) {
    for (const mode of ["light", "dark"]) {
      const palette = accent[mode];
      const surface = modeById[mode].tokens.surface;

      const btnContrast = contrastRatio(palette.accent, palette.accentFg);
      assert.ok(
        btnContrast >= 4.5,
        `Button contrast too low for ${accent.id}/${mode}: ${btnContrast.toFixed(2)}:1`,
      );

      const textContrast = contrastRatio(palette.accentText, surface);
      assert.ok(
        textContrast >= 4.5,
        `Accent text contrast too low for ${accent.id}/${mode}: ${textContrast.toFixed(2)}:1`,
      );
    }
  }
});

test("THEME_PRESETS exposes all 6 required presets with valid mode and accent ids", () => {
  assert.equal(THEME_PRESETS.length, 6);
  const expected = [
    ["Flow Claro", "light", "blue"],
    ["Escuro Executivo", "dark", "blue"],
    ["Escuro Rubi", "dark", "red"],
    ["Claro Rubi", "light", "red"],
    ["Escuro Esmeralda", "dark", "emerald"],
    ["Claro Grafite", "light", "slate"],
  ];

  const ids = new Set();
  for (let i = 0; i < expected.length; i += 1) {
    const [label, mode, accent] = expected[i];
    const preset = THEME_PRESETS[i];
    assert.equal(preset.label, label);
    assert.equal(preset.mode, mode);
    assert.equal(preset.accent, accent);
    assert.equal(normalizeThemeMode(preset.mode), preset.mode);
    assert.equal(normalizeThemeAccent(preset.accent), preset.accent);
    assert.ok(!ids.has(preset.id), `Duplicate preset id: ${preset.id}`);
    ids.add(preset.id);
  }
});

// ---------------------------------------------------------------------------
// /conta: secao=empresa (monta o ThemeForm) <-> secao=perfil (desmonta)
// ---------------------------------------------------------------------------
function visitAccount({ userPref, company, schemeHint }) {
  const attrs = {
    "data-theme": resolveEffectiveThemeMode({ userPref, companyMode: company.mode, schemeHint }),
    "data-accent": company.accent,
  };
  const modes = [attrs["data-theme"]];
  const root = {
    setAttribute(name, value) {
      attrs[name] = value;
      if (name === "data-theme") modes.push(value);
    },
  };
  const preview = (mode, accent) => applyCompanyThemePreview(root, { mode, accent, userPref });
  return {
    attrs,
    modes,
    openCompany: () => preview(company.mode, company.accent),
    pick: preview,
    openProfile: () => preview(company.mode, company.accent),
  };
}

test("conta: preferência pessoal vence o padrão da empresa ao navegar entre empresa e perfil", () => {
  for (const [userPref, companyMode, expected, schemeHint] of [
    ["light", "dark", "light"],
    ["dark", "light", "dark"],
    ["system", "dark", "light", "light"],
  ]) {
    const page = visitAccount({ userPref, schemeHint, company: { mode: companyMode, accent: "blue" } });
    page.openCompany();
    page.openProfile();
    page.openCompany();
    page.pick(companyMode, "red"); // o dono testa outro tema da empresa
    assert.equal(page.attrs["data-accent"], "red", "a cor de destaque é sempre a da empresa");
    page.openProfile();
    assert.deepEqual([...new Set(page.modes)], [expected], `${userPref} sobre empresa ${companyMode}`);
    assert.equal(page.attrs["data-accent"], "blue");
  }
});

test("conta: em Padrão da empresa, a prévia muda o modo e volta ao sair sem salvar", () => {
  const page = visitAccount({ userPref: "", company: { mode: "dark", accent: "blue" } });
  page.openCompany();
  assert.equal(page.attrs["data-theme"], "dark");
  page.pick("light", "red");
  assert.equal(page.attrs["data-theme"], "light");
  page.openProfile();
  assert.deepEqual(page.attrs, { "data-theme": "dark", "data-accent": "blue" });
});

test("conta: o formulário de tema da empresa não escreve data-theme por conta própria", () => {
  const form = readFileSync(new URL("../app/(app)/conta/theme-form.js", import.meta.url), "utf8");
  assert.doesNotMatch(form, /setAttribute/);
  assert.match(form, /applyCompanyThemePreview\(root, \{ mode, accent, userPref \}\)/);
});
