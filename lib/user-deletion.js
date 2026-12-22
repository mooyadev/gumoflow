// Exclusão de login pelo dono da plataforma (/usuarios), com o banco injetado.
//
// - Exige a confirmação digitada: o e-mail exato do login (sem diferenciar
//   maiúsculas). Sem isso nada é apagado.
// - Apaga as empresas próprias do login (clientes, catálogo, pedidos, estoque)
//   somente se nenhuma outra pessoa usa essas empresas.
// - Registros da Gumô IA (ai_usage_logs): os das empresas apagadas somem junto;
//   os feitos em empresas compartilhadas continuam contando na cota da empresa,
//   mas o e-mail é anonimizado (o consumo do mês não "zera" ao apagar alguém).

import { normalizeEmail } from "./auth-email.js";

export function anonymizedAiEmail(userId) {
  return `login-removido-${Number(userId)}@removido.invalid`;
}

export async function deleteLoginCore(db, { actor, targetId: rawTargetId, confirmation }) {
  if (!actor?.isOwner) return { ok: false, reason: "forbidden" };

  const id = Number(rawTargetId);
  const target = Number.isInteger(id) && id > 0
    ? await db.prepare("SELECT id, email, is_owner FROM users WHERE id = ?").bind(id).first()
    : null;
  if (!target) return { ok: false, reason: "sumiu" };
  if (Number(target.id) === Number(actor.id) || Number(target.is_owner) === 1) {
    return { ok: false, reason: "dono" };
  }

  const typed = normalizeEmail(confirmation);
  if (!typed || typed !== normalizeEmail(target.email)) {
    return { ok: false, reason: "confirmacao" };
  }

  // A empresa de um login só pode sumir se ninguém mais a usa.
  const sharedWithOthers = await db
    .prepare(
      `SELECT 1 AS found
         FROM companies c
         JOIN company_users m ON m.company_id = c.id
        WHERE c.user_id = ? AND m.user_id <> ?
        LIMIT 1`,
    )
    .bind(id, id)
    .first();
  if (sharedWithOthers) return { ok: false, reason: "compartilhada" };

  const email = normalizeEmail(target.email);
  const theirCompanies = "SELECT id FROM companies WHERE user_id = ?";
  const theirProducts = `SELECT id FROM products WHERE company_id IN (${theirCompanies})`;
  const theirOrders = `SELECT id FROM orders WHERE company_id IN (${theirCompanies})`;

  // A ordem importa: as tabelas filhas não têm ON DELETE CASCADE.
  await db.batch([
    db.prepare("UPDATE orders SET created_by = NULL WHERE created_by = ?").bind(id),
    db.prepare("UPDATE stock_movements SET created_by = NULL WHERE created_by = ?").bind(id),
    db.prepare(`DELETE FROM stock_movements WHERE product_id IN (${theirProducts})`).bind(id),
    db.prepare(`DELETE FROM order_items WHERE order_id IN (${theirOrders})`).bind(id),
    db.prepare(`DELETE FROM pedido_parcelas WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare(`DELETE FROM catalogo_links WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare(`DELETE FROM quote_view_hits WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare(`DELETE FROM product_images WHERE product_id IN (${theirProducts})`).bind(id),
    db.prepare(`DELETE FROM orders WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare(`DELETE FROM cliente_produto_precos WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare(`DELETE FROM produto_faixas_preco WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare(`DELETE FROM products WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare(`DELETE FROM clients WHERE company_id IN (${theirCompanies})`).bind(id),
    // IA: some com as empresas apagadas; nas demais, fica anônimo e segue na cota.
    db.prepare(`DELETE FROM ai_usage_logs WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare("UPDATE ai_usage_logs SET user_email = ? WHERE user_email = ?").bind(anonymizedAiEmail(id), email),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?").bind(String(id)),
    // Tira o acesso às empresas compartilhadas, sem apagar os dados delas.
    db.prepare("DELETE FROM company_users WHERE user_id = ?").bind(id),
    db.prepare(`DELETE FROM company_users WHERE company_id IN (${theirCompanies})`).bind(id),
    db.prepare("DELETE FROM companies WHERE user_id = ?").bind(id),
    // Some o histórico de convites do login apagado.
    db.prepare("DELETE FROM invites WHERE lower(email) = ?").bind(email),
    db.prepare("DELETE FROM users WHERE id = ?").bind(id),
  ]);

  return { ok: true };
}
