"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  normalizeThemeAccent,
  normalizeThemeMode,
  THEME_ACCENTS,
  THEME_MODES,
  THEME_PRESETS,
} from "@/lib/themes";
import { saveCompanyTheme } from "./actions";

const MODE_LOOKUP = Object.fromEntries(THEME_MODES.map((m) => [m.id, m]));
const ACCENT_LOOKUP = Object.fromEntries(THEME_ACCENTS.map((a) => [a.id, a]));

function applyLiveDomTheme(mode, accent) {
  const root = document.getElementById("gf-app-root");
  if (!root) return;
  root.setAttribute("data-theme", mode);
  root.setAttribute("data-accent", accent);
}

function SaveThemeButton({ disabled }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-primary" disabled={pending || disabled}>
      {pending ? "Salvando…" : "Salvar tema"}
    </button>
  );
}

export default function ThemeForm({
  id,
  initialMode = "light",
  initialAccent = "blue",
  personalMode = "",
}) {
  const savedMode = normalizeThemeMode(initialMode);
  // Ao sair sem salvar, volta ao modo que o login realmente usa (pessoal ou da empresa).
  const restoreMode = personalMode === "light" || personalMode === "dark" ? personalMode : savedMode;
  const savedAccent = normalizeThemeAccent(initialAccent);

  const [mode, setMode] = useState(savedMode);
  const [accent, setAccent] = useState(savedAccent);
  const submittingRef = useRef(false);

  const hasChanges = mode !== savedMode || accent !== savedAccent;

  // Aplica preview instantâneo no DOM conforme o dono clica nos presets, modo ou cor.
  useEffect(() => {
    applyLiveDomTheme(mode, accent);
  }, [mode, accent]);

  // Se o dono sair da tela sem salvar, restaura o tema persistido no banco.
  useEffect(() => {
    return () => {
      if (!submittingRef.current) {
        applyLiveDomTheme(restoreMode, savedAccent);
      }
    };
  }, [restoreMode, savedAccent]);

  function pickPreset(preset) {
    setMode(preset.mode);
    setAccent(preset.accent);
  }

  function restoreSaved() {
    setMode(savedMode);
    setAccent(savedAccent);
    applyLiveDomTheme(savedMode, savedAccent);
  }

  return (
    <form
      action={saveCompanyTheme}
      onSubmit={() => {
        submittingRef.current = true;
      }}
      className="gf-theme-form"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="theme_mode" value={mode} />
      <input type="hidden" name="theme_accent" value={accent} />

      <div>
        <p className="gf-theme-block-title">Temas prontos (1 clique)</p>
        <div className="gf-theme-presets" role="radiogroup" aria-label="Temas prontos">
          {THEME_PRESETS.map((preset) => {
            const isSelected = mode === preset.mode && accent === preset.accent;
            const modeTokens = MODE_LOOKUP[preset.mode].tokens;
            const accentPalette = ACCENT_LOOKUP[preset.accent][preset.mode];
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                className={`gf-theme-preset${isSelected ? " is-selected" : ""}`}
                onClick={() => pickPreset(preset)}
              >
                <span
                  className="gf-theme-mini"
                  style={{ backgroundColor: modeTokens.bg }}
                  aria-hidden="true"
                >
                  <span
                    className="gf-theme-mini-side"
                    style={{
                      backgroundColor: modeTokens.surface,
                      border: `1px solid ${modeTokens.border}`,
                    }}
                  >
                    <span
                      className="gf-theme-mini-pill"
                      style={{ backgroundColor: accentPalette.accent }}
                    />
                    <span
                      className="gf-theme-mini-line"
                      style={{ backgroundColor: modeTokens.textMuted }}
                    />
                    <span
                      className="gf-theme-mini-line"
                      style={{ backgroundColor: modeTokens.textMuted }}
                    />
                  </span>
                  <span
                    className="gf-theme-mini-card"
                    style={{
                      backgroundColor: modeTokens.surface,
                      border: `1px solid ${modeTokens.border}`,
                    }}
                  >
                    <span
                      className="gf-theme-mini-line"
                      style={{ backgroundColor: modeTokens.text, width: "68%" }}
                    />
                    <span
                      className="gf-theme-mini-cta"
                      style={{ backgroundColor: accentPalette.accent }}
                    />
                  </span>
                </span>

                <span className="gf-theme-preset-meta">
                  <strong>{preset.label}</strong>
                  {isSelected && <span className="gf-theme-preset-tag">Ativo</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="gf-theme-fine">
        <div>
          <p className="gf-theme-block-title">Modo</p>
          <div className="gf-mode-group" role="radiogroup" aria-label="Modo de cor">
            {THEME_MODES.map((item) => {
              const isActive = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  className={`gf-mode-btn${isActive ? " is-active" : ""}`}
                  onClick={() => setMode(item.id)}
                >
                  {item.id === "light" ? (
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="5" />
                      <line x1="12" y1="1" x2="12" y2="3" />
                      <line x1="12" y1="21" x2="12" y2="23" />
                      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                      <line x1="1" y1="12" x2="3" y2="12" />
                      <line x1="21" y1="12" x2="23" y2="12" />
                      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                    </svg>
                  ) : (
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                    </svg>
                  )}
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="gf-theme-block-title">Cor de destaque</p>
          <div className="gf-swatch-grid" role="radiogroup" aria-label="Cor de destaque">
            {THEME_ACCENTS.map((item) => {
              const isActive = accent === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  className={`gf-swatch-btn${isActive ? " is-active" : ""}`}
                  onClick={() => setAccent(item.id)}
                >
                  <span
                    className="gf-swatch-dot"
                    style={{ backgroundColor: item.swatch }}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="gf-theme-actions">
        <SaveThemeButton disabled={!hasChanges} />
        {hasChanges && (
          <>
            <button type="button" className="btn" onClick={restoreSaved}>
              Restaurar tema atual
            </button>
            <span className="gf-theme-live-note">
              Pré-visualização ativa — clique em “Salvar tema” para aplicar a toda a empresa.
            </span>
          </>
        )}
      </div>
    </form>
  );
}
