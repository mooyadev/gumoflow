export const STATUS = {
  orcamento: { label: "Orçamento", cls: "badge-quote" },
  aprovado: { label: "Aprovado", cls: "badge-ok" },
  separacao: { label: "Separação", cls: "badge-warn" },
  enviado: { label: "Enviado", cls: "badge-info" },
  entregue: { label: "Entregue", cls: "badge-done" },
  cancelado: { label: "Cancelado", cls: "badge-off" },
};

export const FLOW = ["orcamento", "aprovado", "separacao", "enviado", "entregue"];

// Pedido efetivado: conta como venda (orçamento aberto e cancelado não contam).
export const SOLD_STATUSES = Object.freeze(["aprovado", "separacao", "enviado", "entregue"]);

export function statusLabel(status) {
  return STATUS[status]?.label ?? status;
}

export function nextStatus(status) {
  const index = FLOW.indexOf(status);
  if (index < 0 || index >= FLOW.length - 1) return null;
  return FLOW[index + 1];
}
