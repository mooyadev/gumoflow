// Seed da conta administrativa inicial do Gumô Flow.
// Regra de segurança (F-P0-1): não existe senha padrão. Sem SEED_PASSWORD
// (mínimo de 8 caracteres) nenhuma conta é criada, e os dados de exemplo
// (clientes, produtos e pedidos) nunca entram em produção, a menos que
// SEED_DEMO_DATA=1 seja definido de forma explícita.
import { hashPassword } from "./password.js";

export const SEED_ADMIN_EMAIL = "admin@vendafacil.com";
export const SEED_PASSWORD_MIN_LENGTH = 8;

export function resolveSeedPlan(env = {}) {
  const password = String(env?.SEED_PASSWORD || "");
  if (password.length < SEED_PASSWORD_MIN_LENGTH) {
    return { createAdmin: false, demoData: false, password: null };
  }
  const isProduction = String(env?.NODE_ENV || "") === "production";
  const demoData = !isProduction || String(env?.SEED_DEMO_DATA || "") === "1";
  return { createAdmin: true, demoData, password };
}

/**
 * Cria a conta seed somente quando SEED_PASSWORD está definido.
 * `onCreated` recebe { demoData } para preparar empresa e dados de exemplo.
 */
export async function seedAdminAccount(db, env = {}, { onCreated } = {}) {
  const plan = resolveSeedPlan(env);
  if (!plan.createAdmin) return { created: false, demoData: false };

  const existing = await db
    .prepare("SELECT id FROM users WHERE email = ?")
    .bind(SEED_ADMIN_EMAIL)
    .first();
  if (existing) return { created: false, demoData: false };

  const admin = await db
    .prepare(
      "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING",
    )
    .bind("Equipe Gumô", SEED_ADMIN_EMAIL, await hashPassword(plan.password))
    .run();

  if (!admin?.meta?.changes) return { created: false, demoData: false };

  if (typeof onCreated === "function") {
    await onCreated({ demoData: plan.demoData });
  }
  return { created: true, demoData: plan.demoData };
}
