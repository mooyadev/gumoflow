"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { get, getDB, run } from "@/lib/db";
import {
  deleteClientPriceRule,
  normalizePct,
  parseMoneyToCents,
  saveClientPriceRule,
} from "@/lib/pricing";
import { canManageCompany, canUseModule } from "@/lib/roles";

const text = (value) => String(value ?? "").trim();

const optional = (value, max = 120) => {
  const clean = text(value).slice(0, max);
  return clean || null;
};

// Campo vazio = 0%. Valor fora de 0–100 = inválido (null).
function parseDiscount(value) {
  const raw = text(value);
  if (!raw) return 0;
  return normalizePct(raw);
}

function parseInteger(input, fallback = 0) {
  const digits = String(input ?? "").replace(/[^\d-]/g, "");
  const value = Number(digits);
  return Number.isInteger(value) ? value : fallback;
}

export async function createClient(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const name = text(formData.get("name"));
  if (!name) redirect("/clientes?erro=dados");

  // Desconto padrão é política de preço: exige o módulo de catálogo e preços.
  const canManage = await canUseModule(user.id, company.id, "catalogo");
  const discount = canManage ? parseDiscount(formData.get("default_discount_pct")) : 0;
  if (discount === null) redirect("/clientes?erro=desconto");

  await run(
    `INSERT INTO clients (company_id, name, phone, document, address, inscricao_estadual, ponto_referencia, default_discount_pct)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      company.id,
      name,
      text(formData.get("phone")),
      text(formData.get("document")),
      text(formData.get("address")),
      optional(formData.get("inscricao_estadual"), 30),
      optional(formData.get("ponto_referencia"), 200),
      discount,
    ],
  );

  revalidatePath("/clientes");
  revalidatePath("/pedidos/novo");
  redirect("/clientes?ok=cliente");
}

// Desativa sem apagar: o histórico de pedidos continua igual.
export async function setClientActive(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  // Tirar um cliente da lista é decisão do dono da empresa.
  if (!(await canManageCompany(user.id, company.id))) redirect("/clientes?erro=dono");

  const id = parseInteger(formData.get("id"));
  const active = String(formData.get("active")) === "1" ? 1 : 0;

  if (!(await get("SELECT id FROM clients WHERE id = ? AND company_id = ?", [id, company.id]))) {
    redirect("/clientes?erro=dados");
  }

  await run("UPDATE clients SET active = ? WHERE id = ? AND company_id = ?", [
    active,
    id,
    company.id,
  ]);

  revalidatePath("/clientes");
  revalidatePath("/pedidos");
  revalidatePath("/pedidos/novo");
  redirect(active ? "/clientes?ok=reativado" : "/clientes?ok=desativado");
}

export async function updateClient(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const id = parseInteger(formData.get("id"));
  if (!(await get("SELECT id FROM clients WHERE id = ? AND company_id = ?", [id, company.id]))) {
    redirect("/clientes?erro=dados");
  }

  const name = text(formData.get("name"));
  if (!name) redirect("/clientes?erro=dados");

  const back = text(formData.get("returnTo")) === "ficha" ? `/clientes/${id}` : "/clientes";

  await run(
    `UPDATE clients
        SET name = ?, phone = ?, document = ?, address = ?, inscricao_estadual = ?, ponto_referencia = ?
      WHERE id = ? AND company_id = ?`,
    [
      name,
      text(formData.get("phone")),
      text(formData.get("document")),
      text(formData.get("address")),
      optional(formData.get("inscricao_estadual"), 30),
      optional(formData.get("ponto_referencia"), 200),
      id,
      company.id,
    ],
  );

  // Desconto padrão exige o módulo de catálogo e preços (o campo nem aparece para vendedor).
  if (formData.has("default_discount_pct") && (await canUseModule(user.id, company.id, "catalogo"))) {
    const discount = parseDiscount(formData.get("default_discount_pct"));
    if (discount === null) redirect(`${back}?erro=desconto`);
    await run("UPDATE clients SET default_discount_pct = ? WHERE id = ? AND company_id = ?", [
      discount,
      id,
      company.id,
    ]);
  }

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  revalidatePath("/pedidos");
  redirect(`${back}?ok=salvo`);
}

// ---------------------------------------------------------------------------
// Preços especiais (cliente_produto_precos) — exige o módulo de catálogo e preços.
// ---------------------------------------------------------------------------
export async function saveClientPrice(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const clientId = parseInteger(formData.get("clientId"));
  const back = `/clientes/${clientId}`;
  if (!(await canUseModule(user.id, company.id, "catalogo"))) redirect(`${back}?erro=dono-preco`);

  const mode = text(formData.get("mode"));
  const db = await getDB();
  const result = await saveClientPriceRule(db, company.id, {
    clientId,
    productId: parseInteger(formData.get("productId")),
    mode,
    fixedPriceCents: mode === "fixed" ? parseMoneyToCents(formData.get("value")) : null,
    discountPct: mode === "discount_pct" ? normalizePct(formData.get("value")) : null,
  });
  if (!result.ok) redirect(`${back}?erro=regra-${result.code}`);

  revalidatePath(back);
  revalidatePath("/pedidos/novo");
  redirect(`${back}?ok=regra`);
}

export async function removeClientPrice(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const clientId = parseInteger(formData.get("clientId"));
  const back = `/clientes/${clientId}`;
  if (!(await canUseModule(user.id, company.id, "catalogo"))) redirect(`${back}?erro=dono-preco`);

  const db = await getDB();
  await deleteClientPriceRule(db, company.id, {
    clientId,
    productId: parseInteger(formData.get("productId")),
  });

  revalidatePath(back);
  revalidatePath("/pedidos/novo");
  redirect(`${back}?ok=regra-removida`);
}
