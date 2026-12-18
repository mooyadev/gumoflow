"use client";

import { useEffect } from "react";
import { THEME_COLOR_BY_MODE, THEME_SCHEME_COOKIE } from "@/lib/themes";

function setThemeColor(mode) {
  const color = THEME_COLOR_BY_MODE[mode];
  if (!color) return;
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = color;
    document.head.appendChild(meta);
    return;
  }
  metas.forEach((meta) => {
    // No modo Automático o Next gera uma meta por media query: mantém a de cada esquema.
    if (meta.media) return;
    meta.content = color;
  });
}

// Aplica o tema "Automático" (prefers-color-scheme) sem script inline: lê o
// esquema do aparelho, atualiza data-theme, guarda a leitura em cookie para o
// próximo render no servidor vir certo e acompanha a troca claro/escuro ao vivo.
export function ThemeSync({ pref = "" }) {
  useEffect(() => {
    const root = document.getElementById("gf-app-root");
    if (!root) return undefined;

    if (pref !== "system" || typeof window.matchMedia !== "function") {
      setThemeColor(root.getAttribute("data-theme"));
      return undefined;
    }

    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const mode = query.matches ? "dark" : "light";
      root.setAttribute("data-theme", mode);
      document.cookie = `${THEME_SCHEME_COOKIE}=${mode}; path=/; max-age=31536000; samesite=lax`;
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [pref]);

  return null;
}
