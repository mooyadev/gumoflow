"use client";

import { useId, useState } from "react";
import { useFormStatus } from "react-dom";

function SubmitButton({ disabled }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-sm btn-danger-ghost" disabled={disabled || pending}>
      {pending ? "Apagando…" : "Apagar definitivamente"}
    </button>
  );
}

// Exclusão com confirmação digitada: o botão final só libera com o e-mail exato
// do login. O servidor confere de novo (lib/user-deletion.js).
export default function DeleteLoginButton({ action, id, email, warning }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const matches = typed.trim().toLowerCase() === String(email).trim().toLowerCase();

  if (!open) {
    return (
      <button type="button" className="btn btn-sm btn-danger-ghost" onClick={() => setOpen(true)}>
        Apagar
      </button>
    );
  }

  return (
    <form action={action} className="gf-delete-login-panel" role="group" aria-label={`Apagar ${email}`}>
      <input type="hidden" name="id" value={id} />
      <p className="small">{warning}</p>
      <label htmlFor={inputId} className="small">
        Para confirmar, digite <strong>{email}</strong>
      </label>
      <input
        id={inputId}
        name="confirm_email"
        type="email"
        autoComplete="off"
        autoFocus
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        placeholder={email}
        required
      />
      <div className="gf-delete-login-actions">
        <SubmitButton disabled={!matches} />
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setOpen(false);
            setTyped("");
          }}
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
