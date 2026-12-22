"use client";

import { useFormStatus } from "react-dom";
import { repeatOrder } from "./actions";

function Submit({ label, className }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      title="Cria um orçamento novo com os mesmos itens e os preços de hoje"
    >
      {pending ? "Repetindo…" : label}
    </button>
  );
}

// Repete um pedido (`orderId`) ou o último pedido efetivado de um cliente (`clientId`).
// `fields` leva a tela de origem, para voltar a ela se algo impedir a repetição.
export default function RepeatButton({ fields, label = "Repetir pedido", className = "btn" }) {
  return (
    <form action={repeatOrder}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Submit label={label} className={className} />
    </form>
  );
}
