"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, getDB } from "@/lib/db";
import { canManageCompany } from "@/lib/roles";

const LIMIT = 500;
const text = (value) => String(value ?? "").trim();

function rowsOf(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter(Array.isArray)
    .map((row) => row.map((cell) => String(cell ?? "")));
}

// Ignora a primeira linha quando ela é o cabeçalho da planilha.
function withoutHeader(rows, firstColumn) {
  if (rows.length === 0) return rows;
  return String(rows[0][0] ?? "")
    .toLowerCase()
    .includes(firstColumn)
    ? rows.slice(1)
    : rows;
}

function parseMoney(input) {
  const raw = String(input ?? "")
    .trim()
    .replace(/[^\d.,-]/g, "");
  if (!raw) return 0;
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

function parseInteger(input) {
  const digits = String(input ?? "").replace(/[^\d-]/g, "");
  const value = Number(digits);
  return Number.isInteger(value) ? value : 0;
}

// Entra com clientes de uma planilha. Nome repetido é pulado.
export async function importClients(input) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const rows = withoutHeader(rowsOf(input), "nome");
  if (rows.length === 0) return { ok: false, error: "A planilha está vazia." };
  if (rows.length > LIMIT) {
    return { ok: false, error: `Mande até ${LIMIT} linhas por vez.` };
  }

  const existing = new Set(
    (await all("SELECT name FROM clients WHERE company_id = ?", [company.id])).map((row) =>
      String(row.name).trim().toLowerCase(),
    ),
  );

  const db = await getDB();
  const statements = [];
  let skipped = 0;

  for (const row of rows) {
    const name = text(row[0]).slice(0, 120);
    if (!name) {
      skipped += 1;
      continue;
    }
    if (existing.has(name.toLowerCase())) {
      skipped += 1;
      continue;
    }
    existing.add(name.toLowerCase());

    statements.push(
      db
        .prepare("INSERT INTO clients (company_id, name, phone, document, address) VALUES (?, ?, ?, ?, ?)")
        .bind(company.id, name, text(row[1]), text(row[2]), text(row[3])),
    );
  }

  if (statements.length > 0) await db.batch(statements);

  revalidatePath("/clientes");
  revalidatePath("/pedidos/novo");
  return { ok: true, created: statements.length, skipped };
}

// Entra com produtos de uma planilha. Código repetido é pulado.
export async function importProducts(input) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canManageCompany(user.id, company.id))) {
    return { ok: false, error: "Só o dono da empresa pode importar o catálogo." };
  }

  const rows = withoutHeader(rowsOf(input), "código");
  if (rows.length === 0) return { ok: false, error: "A planilha está vazia." };
  if (rows.length > LIMIT) {
    return { ok: false, error: `Mande até ${LIMIT} linhas por vez.` };
  }

  const existing = new Set(
    (await all("SELECT code FROM products WHERE company_id = ?", [company.id])).map((row) =>
      String(row.code).trim().toUpperCase(),
    ),
  );

  const db = await getDB();
  const statements = [];
  let created = 0;
  let skipped = 0;

  for (const row of rows) {
    const code = text(row[0]).toUpperCase().slice(0, 40);
    const name = text(row[1]).slice(0, 140);
    if (!code || !name || existing.has(code)) {
      skipped += 1;
      continue;
    }
    existing.add(code);
    created += 1;

    const stock = Math.max(0, parseInteger(row[5]));

    statements.push(
      db
        .prepare(
          `INSERT INTO products (company_id, name, code, category, unit, price_cents, stock, min_stock, active, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))`,
        )
        .bind(
          company.id,
          name,
          code,
          text(row[2]).slice(0, 60) || "Geral",
          text(row[3]).slice(0, 12) || "un",
          parseMoney(row[4]),
          stock,
          Math.max(0, parseInteger(row[6])),
        ),
    );

    if (stock > 0) {
      statements.push(
        db
          .prepare(
            "INSERT INTO stock_movements (product_id, delta, reason, created_by) VALUES ((SELECT id FROM products WHERE code = ? AND company_id = ?), ?, 'Importação de planilha', ?)",
          )
          .bind(code, company.id, stock, user.id),
      );
    }
  }

  if (statements.length > 0) await db.batch(statements);

  revalidatePath("/catalogo");
  revalidatePath("/pedidos/novo");
  return { ok: true, created, skipped };
}
