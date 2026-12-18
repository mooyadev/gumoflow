import { cache } from "react";
import { get } from "./db";

// Contagens reais usadas pelo onboarding (Primeiros passos). Uma única consulta
// por requisição (cache do React compartilhado entre layout e painel), sempre
// filtrada por company_id.
export const getOnboardingCounts = cache(async function getOnboardingCounts(companyId) {
  if (!companyId) return { products: 0, clients: 0, orders: 0 };
  const row = await get(
    `SELECT (SELECT COUNT(*) FROM products WHERE company_id = ?) AS products,
            (SELECT COUNT(*) FROM clients WHERE company_id = ?) AS clients,
            (SELECT COUNT(*) FROM orders WHERE company_id = ?) AS orders`,
    [companyId, companyId, companyId],
  );
  return {
    products: Number(row?.products ?? 0),
    clients: Number(row?.clients ?? 0),
    orders: Number(row?.orders ?? 0),
  };
});
