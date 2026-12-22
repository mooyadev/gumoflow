/**
 * Formata centavos em Real Brasileiro (BRL) para exibição.
 * Nunca use este valor para guardar em banco — somente para exibir ao usuário.
 */
export function formatMoney(cents) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    Number(cents || 0) / 100,
  );
}
