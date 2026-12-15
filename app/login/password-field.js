"use client";

import { useState } from "react";

// Olhinho no estilo do "ô": acento circunflexo em Azul Flow sobre um círculo
// aberto. Na senha oculta, o círculo leva um risco diagonal.
function PasswordEye({ visible }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M5.2 5.6 10 1.6l4.8 4"
        stroke="#2563EB"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx="10"
        cy="13.2"
        r="4.4"
        stroke="#09090F"
        strokeWidth="1.8"
        opacity={visible ? 1 : 0.55}
      />
      {visible ? (
        <circle cx="10" cy="13.2" r="1" fill="#09090F" opacity="0.45" />
      ) : (
        <path
          d="M6.9 16.3 13.1 10.1"
          stroke="#6B7280"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function PasswordField({ defaultValue = "" }) {
  const [visible, setVisible] = useState(false);

  return (
    <label className="field">
      <span>Senha</span>
      <span className="field-wrap">
        <input
          type={visible ? "text" : "password"}
          name="password"
          defaultValue={defaultValue}
          placeholder="Sua senha"
          autoComplete="current-password"
          required
        />
        <button
          type="button"
          className="field-eye"
          aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
          aria-pressed={visible}
          onClick={() => setVisible((current) => !current)}
        >
          <PasswordEye visible={visible} />
        </button>
      </span>
    </label>
  );
}
