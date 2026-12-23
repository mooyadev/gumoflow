// Catálogo curado de temas do Gumô Flow (Paleta H2 claro e escuro).
// Zero dependências externas — compatível com Cloudflare Workers, Node.js e browser.

export const DEFAULT_THEME_MODE = "light";
export const DEFAULT_THEME_ACCENT = "blue";

export const THEME_MODES = [
  {
    id: "light",
    label: "Claro",
    description: "Fundo claro e cartões brancos (Paleta H2).",
    tokens: {
      bg: "#F7F8FC",
      surface: "#FFFFFF",
      surface2: "#FAFBFD",
      border: "#E5E7EB",
      text: "#09090F",
      textMuted: "#52526B",
    },
  },
  {
    id: "dark",
    label: "Escuro",
    description: "Fundo escuro profundo com alto contraste (Paleta H2).",
    tokens: {
      bg: "#09090F",
      surface: "#12131F",
      surface2: "#181A2A",
      border: "#232436",
      text: "#FFFFFF",
      textMuted: "#9CA3AF",
    },
  },
];

// 6 cores de destaque com contraste WCAG AA (>= 4.5:1) validado nos modos claro e escuro.
export const THEME_ACCENTS = [
  {
    id: "blue",
    label: "Azul Flow",
    swatch: "#2563EB",
    light: {
      accent: "#2563EB",
      accentHover: "#1D4ED8",
      accentFg: "#FFFFFF",
      accentText: "#1D4ED8",
      accentSoft: "#EFF6FF",
      accentBorder: "#BFDBFE",
    },
    dark: {
      accent: "#2563EB",
      accentHover: "#1D4ED8",
      accentFg: "#FFFFFF",
      accentText: "#60A5FA",
      accentSoft: "rgba(59, 130, 246, 0.18)",
      accentBorder: "rgba(96, 165, 250, 0.38)",
    },
  },
  {
    id: "red",
    label: "Vermelho Rubi",
    swatch: "#DC2626",
    light: {
      accent: "#DC2626",
      accentHover: "#B91C1C",
      accentFg: "#FFFFFF",
      accentText: "#B91C1C",
      accentSoft: "#FEF2F2",
      accentBorder: "#FECACA",
    },
    dark: {
      accent: "#DC2626",
      accentHover: "#B91C1C",
      accentFg: "#FFFFFF",
      accentText: "#F87171",
      accentSoft: "rgba(239, 68, 68, 0.18)",
      accentBorder: "rgba(248, 113, 113, 0.38)",
    },
  },
  {
    id: "emerald",
    label: "Verde Esmeralda",
    swatch: "#059669",
    light: {
      accent: "#047857",
      accentHover: "#065F46",
      accentFg: "#FFFFFF",
      accentText: "#047857",
      accentSoft: "#ECFDF5",
      accentBorder: "#A7F3D0",
    },
    dark: {
      accent: "#10B981",
      accentHover: "#34D399",
      accentFg: "#042F2E",
      accentText: "#34D399",
      accentSoft: "rgba(16, 185, 129, 0.18)",
      accentBorder: "rgba(52, 211, 153, 0.38)",
    },
  },
  {
    id: "violet",
    label: "Roxo Índigo",
    swatch: "#7C3AED",
    light: {
      accent: "#6D28D9",
      accentHover: "#5B21B6",
      accentFg: "#FFFFFF",
      accentText: "#6D28D9",
      accentSoft: "#F5F3FF",
      accentBorder: "#DDD6FE",
    },
    dark: {
      accent: "#7C3AED",
      accentHover: "#6D28D9",
      accentFg: "#FFFFFF",
      accentText: "#A78BFA",
      accentSoft: "rgba(139, 92, 246, 0.20)",
      accentBorder: "rgba(167, 139, 250, 0.38)",
    },
  },
  {
    id: "amber",
    label: "Âmbar Cobre",
    swatch: "#D97706",
    light: {
      accent: "#B45309",
      accentHover: "#92400E",
      accentFg: "#FFFFFF",
      accentText: "#B45309",
      accentSoft: "#FFFBEB",
      accentBorder: "#FDE68A",
    },
    dark: {
      accent: "#F59E0B",
      accentHover: "#FBBF24",
      accentFg: "#09090F",
      accentText: "#FBBF24",
      accentSoft: "rgba(245, 158, 11, 0.18)",
      accentBorder: "rgba(251, 191, 36, 0.38)",
    },
  },
  {
    id: "slate",
    label: "Grafite Neutro",
    swatch: "#334155",
    light: {
      accent: "#1E293B",
      accentHover: "#0F172A",
      accentFg: "#FFFFFF",
      accentText: "#1E293B",
      accentSoft: "#F1F5F9",
      accentBorder: "#CBD5E1",
    },
    dark: {
      accent: "#E2E8F0",
      accentHover: "#FFFFFF",
      accentFg: "#09090F",
      accentText: "#E2E8F0",
      accentSoft: "rgba(226, 232, 240, 0.14)",
      accentBorder: "rgba(226, 232, 240, 0.32)",
    },
  },
];

// 6 temas prontos (presets rápidos de 1 clique).
export const THEME_PRESETS = [
  {
    id: "flow-claro",
    label: "Flow Claro",
    mode: "light",
    accent: "blue",
  },
  {
    id: "escuro-executivo",
    label: "Escuro Executivo",
    mode: "dark",
    accent: "blue",
  },
  {
    id: "escuro-rubi",
    label: "Escuro Rubi",
    mode: "dark",
    accent: "red",
  },
  {
    id: "claro-rubi",
    label: "Claro Rubi",
    mode: "light",
    accent: "red",
  },
  {
    id: "escuro-esmeralda",
    label: "Escuro Esmeralda",
    mode: "dark",
    accent: "emerald",
  },
  {
    id: "claro-grafite",
    label: "Claro Grafite",
    mode: "light",
    accent: "slate",
  },
];

const MODE_MAP = new Map(THEME_MODES.map((m) => [m.id, m]));
const ACCENT_MAP = new Map(THEME_ACCENTS.map((a) => [a.id, a]));

export function normalizeThemeMode(value) {
  const key = String(value ?? "").trim().toLowerCase();
  return MODE_MAP.has(key) ? key : DEFAULT_THEME_MODE;
}

export function normalizeThemeAccent(value) {
  const key = String(value ?? "").trim().toLowerCase();
  return ACCENT_MAP.has(key) ? key : DEFAULT_THEME_ACCENT;
}

export function resolveCompanyTheme(company) {
  const mode = normalizeThemeMode(company?.theme_mode ?? company?.themeMode);
  const accent = normalizeThemeAccent(company?.theme_accent ?? company?.themeAccent);
  const modeMeta = MODE_MAP.get(mode);
  const accentMeta = ACCENT_MAP.get(accent);
  const preset =
    THEME_PRESETS.find((item) => item.mode === mode && item.accent === accent) ?? null;

  return {
    mode,
    accent,
    modeMeta,
    accentMeta,
    preset,
  };
}

// ---------------------------------------------------------------------------
// Tema pessoal (v1.9.0): cada login escolhe o próprio modo, inclusive vendedores.
// '' = segue o tema da empresa; 'light' / 'dark' fixos; 'system' acompanha o
// sistema operacional. A cor de destaque continua sendo a da empresa.
// ---------------------------------------------------------------------------
export const USER_THEME_PREFS = [
  { id: "", label: "Padrão da empresa", description: "Usa o modo escolhido pelo dono da empresa." },
  { id: "light", label: "Claro", description: "Sempre claro." },
  { id: "dark", label: "Escuro", description: "Sempre escuro." },
  { id: "system", label: "Automático", description: "Acompanha o claro/escuro do seu aparelho." },
];

export const THEME_SCHEME_COOKIE = "gf_scheme";

// Cor da barra do navegador/PWA (meta theme-color) para cada modo.
export const THEME_COLOR_BY_MODE = Object.freeze({ light: "#F7F8FC", dark: "#09090F" });

export function normalizeUserThemePref(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return ["light", "dark", "system"].includes(raw) ? raw : "";
}

/**
 * Modo efetivo da interface: preferência pessoal > tema da empresa.
 * Em 'system', usa a última leitura do aparelho (cookie gf_scheme) quando existir,
 * senão o modo da empresa até o navegador confirmar.
 */
export function resolveEffectiveThemeMode({ userPref, companyMode, schemeHint } = {}) {
  const pref = normalizeUserThemePref(userPref);
  if (pref === "light" || pref === "dark") return pref;
  if (pref === "system" && (schemeHint === "light" || schemeHint === "dark")) return schemeHint;
  return normalizeThemeMode(companyMode);
}

/** themeColor do viewport: fixo por modo ou por media query no modo Automático. */
export function resolveThemeColor({ userPref, effectiveMode }) {
  if (normalizeUserThemePref(userPref) === "system") {
    return [
      { media: "(prefers-color-scheme: light)", color: THEME_COLOR_BY_MODE.light },
      { media: "(prefers-color-scheme: dark)", color: THEME_COLOR_BY_MODE.dark },
    ];
  }
  return THEME_COLOR_BY_MODE[normalizeThemeMode(effectiveMode)];
}

/**
 * Prévia do tema da empresa em /conta. O modo claro/escuro só muda na tela de quem
 * segue "Padrão da empresa": preferência pessoal (inclusive Automático) sempre vence.
 * A cor de destaque é a da empresa para todo mundo.
 */
export function applyCompanyThemePreview(root, { mode, accent, userPref }) {
  if (!root) return;
  if (!normalizeUserThemePref(userPref)) root.setAttribute("data-theme", normalizeThemeMode(mode));
  root.setAttribute("data-accent", normalizeThemeAccent(accent));
}
