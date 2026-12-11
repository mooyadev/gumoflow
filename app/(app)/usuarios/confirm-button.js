"use client";

import { useFormStatus } from "react-dom";

function Button({ label, pendingLabel, className }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? pendingLabel : label}
    </button>
  );
}

// Botão que pede confirmação antes de enviar o formulário.
export default function ConfirmButton({
  action,
  message,
  fields = {},
  label,
  pendingLabel = "Apagando…",
  className,
}) {
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(message)) event.preventDefault();
      }}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button label={label} pendingLabel={pendingLabel} className={className} />
    </form>
  );
}
