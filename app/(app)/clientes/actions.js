"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { get, run } from "@/lib/db";
import { canManageCompany } from "@/lib/roles";

const text = (value) => String(value ?? "").trim();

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

  await run("INSERT INTO clients (company_id, name, phone, document, address) VALUES (?, ?, ?, ?, ?)", [
    company.id,
    name,
    text(formData.get("phone")),
    text(formData.get("document")),
    text(formData.get("address")),
  ]);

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

  await run("UPDATE clients SET name = ?, phone = ?, document = ?, address = ? WHERE id = ? AND company_id = ?", [
    name,
    text(formData.get("phone")),
    text(formData.get("document")),
    text(formData.get("address")),
    id,
    company.id,
  ]);

  revalidatePath("/clientes");
  revalidatePath("/pedidos");
  redirect("/clientes?ok=salvo");
}
