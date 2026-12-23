"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { get, getDB, run } from "@/lib/db";
import { normalizePackNumber, parseTierRows, replaceTierStatements } from "@/lib/pricing";
import { canUseModule } from "@/lib/roles";
import { stockStatements } from "@/lib/stock";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  deleteProductPhoto,
  getPhotoBucket,
  storeProductPhoto,
  validateStoredPhoto,
} from "@/lib/product-photo-store";

async function photoBucket() {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return getPhotoBucket(env);
  } catch {
    return null;
  }
}

// Descrição (texto livre) e características (uma por linha), vindas da embalagem
// pela IA ou digitadas. Sempre texto simples.
function readDescriptionFields(formData) {
  const descricao = optional(text(formData.get("descricao")).replace(/\s+/g, " "), 500);
  const caracteristicas = String(formData.get("caracteristicas") ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " ").slice(0, 80))
    .filter(Boolean)
    .slice(0, 12)
    .join("\n");
  return { descricao, caracteristicas: caracteristicas || null };
}

const text = (value) => String(value ?? "").trim();

function parseMoney(input) {
  const raw = String(input ?? "")
    .trim()
    .replace(/[^\d.,-]/g, "");
  if (!raw) return 0;
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

const optional = (value, max) => {
  const clean = text(value).slice(0, max);
  return clean || null;
};

// NCM: só dígitos (8), guardado como 0000.00.00 quando completo.
function normalizeNcm(value) {
  const digits = String(value ?? "").replace(/\D/g, "").slice(0, 8);
  if (!digits) return null;
  return digits.length === 8 ? `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}` : digits;
}

function parseInteger(input, fallback = 0) {
  const digits = String(input ?? "").replace(/[^\d-]/g, "");
  const value = Number(digits);
  return Number.isInteger(value) ? value : fallback;
}

// Bloco "Atacado e Embalagem": só mexe nas faixas se o formulário trouxe o bloco.
function readVolumeFields(formData, back) {
  if (!formData.has("volume_fields")) return null;
  const parsed = parseTierRows(formData.getAll("tier_qty"), formData.getAll("tier_price"));
  if (!parsed.ok) redirect(`${back}?erro=${parsed.code}`);
  return {
    minQty: normalizePackNumber(formData.get("min_qty")),
    packMultiple: normalizePackNumber(formData.get("pack_multiple")),
    tiers: parsed.tiers,
  };
}

export async function createProduct(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  // Exige o módulo de catálogo, preços e estoque. O vendedor só monta pedido.
  if (!(await canUseModule(user.id, company.id, "catalogo"))) redirect("/catalogo?erro=dono");

  const name = text(formData.get("name"));
  const code = text(formData.get("code")).toUpperCase();

  if (!name || !code) redirect("/catalogo?erro=dados");
  if (await get("SELECT id FROM products WHERE code = ? AND company_id = ?", [code, company.id])) {
    redirect("/catalogo?erro=codigo");
  }

  const price = Math.max(0, parseMoney(formData.get("price")));
  const cost = Math.max(0, parseMoney(formData.get("cost")));
  const stock = Math.max(0, parseInteger(formData.get("stock")));
  const minStock = Math.max(0, parseInteger(formData.get("min_stock")));
  const volume = readVolumeFields(formData, "/catalogo");
  const description = readDescriptionFields(formData);

  // Foto escolhida no cadastro (original ou padronizada com IA, já reduzida no navegador).
  const photo = formData.get("photo");
  const hasPhoto = photo && typeof photo !== "string" && photo.size > 0;
  if (hasPhoto && !validateStoredPhoto({ mime: photo.type, size: photo.size }).ok) {
    redirect("/catalogo?erro=foto");
  }

  const db = await getDB();
  const statements = [
    db
      .prepare(
        `INSERT INTO products (company_id, name, code, category, unit, price_cents, cost_cents, stock, min_stock, active, sku, marca, ncm, min_qty, pack_multiple, descricao, caracteristicas, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .bind(
        company.id,
        name,
        code,
        text(formData.get("category")) || "Geral",
        text(formData.get("unit")) || "un",
        price,
        cost,
        stock,
        minStock,
        optional(formData.get("sku"), 60),
        optional(formData.get("marca"), 80),
        normalizeNcm(formData.get("ncm")),
        volume?.minQty ?? 1,
        volume?.packMultiple ?? 1,
        description.descricao,
        description.caracteristicas,
      ),
  ];
  if (volume?.tiers.length) {
    statements.push(
      ...replaceTierStatements(
        db,
        company.id,
        "SELECT id FROM products WHERE code = ? AND company_id = ?",
        [code, company.id],
        volume.tiers,
      ),
    );
  }

  if (stock > 0) {
    statements.push(
      db
        .prepare(
          "INSERT INTO stock_movements (product_id, delta, reason, created_by) VALUES ((SELECT id FROM products WHERE code = ? AND company_id = ?), ?, 'Entrada inicial', ?)",
        )
        .bind(code, company.id, stock, user.id),
    );
  }

  await db.batch(statements);

  let photoSaved = true;
  if (hasPhoto) {
    try {
      const created = await get("SELECT id FROM products WHERE code = ? AND company_id = ?", [code, company.id]);
      const stored = await storeProductPhoto({
        db,
        bucket: await photoBucket(),
        companyId: company.id,
        productId: Number(created?.id),
        bytes: new Uint8Array(await photo.arrayBuffer()),
        mime: photo.type,
      });
      photoSaved = stored.ok;
    } catch {
      photoSaved = false;
    }
  }

  revalidatePath("/catalogo");
  revalidatePath("/pedidos/novo");
  redirect(photoSaved ? "/catalogo?ok=produto" : "/catalogo?ok=produto-sem-foto");
}

export async function updateProduct(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canUseModule(user.id, company.id, "catalogo"))) redirect("/catalogo?erro=dono");

  const id = parseInteger(formData.get("id"));
  const product = await get("SELECT id FROM products WHERE id = ? AND company_id = ?", [id, company.id]);
  if (!product) redirect("/catalogo?erro=dados");

  const name = text(formData.get("name"));
  const code = text(formData.get("code")).toUpperCase();
  if (!name || !code) redirect("/catalogo?erro=dados");

  if (
    await get("SELECT id FROM products WHERE code = ? AND company_id = ? AND id <> ?", [
      code,
      company.id,
      id,
    ])
  ) {
    redirect("/catalogo?erro=codigo");
  }

  const volume = readVolumeFields(formData, "/catalogo");
  const description = readDescriptionFields(formData);
  const db = await getDB();
  const update = db
    .prepare(
      `UPDATE products
          SET name = ?, code = ?, category = ?, unit = ?, price_cents = ?, cost_cents = ?, min_stock = ?, active = ?,
              sku = ?, marca = ?, ncm = ?, descricao = ?, caracteristicas = ?, updated_at = datetime('now')
        WHERE id = ? AND company_id = ?`,
    )
    .bind(
      name,
      code,
      text(formData.get("category")) || "Geral",
      text(formData.get("unit")) || "un",
      Math.max(0, parseMoney(formData.get("price"))),
      Math.max(0, parseMoney(formData.get("cost"))),
      Math.max(0, parseInteger(formData.get("min_stock"))),
      formData.get("active") === "1" ? 1 : 0,
      optional(formData.get("sku"), 60),
      optional(formData.get("marca"), 80),
      normalizeNcm(formData.get("ncm")),
      description.descricao,
      description.caracteristicas,
      id,
      company.id,
    );
  const statements = [update];
  if (volume) {
    statements.push(
      db
        .prepare("UPDATE products SET min_qty = ?, pack_multiple = ?, updated_at = datetime('now') WHERE id = ? AND company_id = ?")
        .bind(volume.minQty, volume.packMultiple, id, company.id),
      ...replaceTierStatements(
        db,
        company.id,
        "SELECT id FROM products WHERE id = ? AND company_id = ?",
        [id, company.id],
        volume.tiers,
      ),
    );
  }
  await db.batch(statements);

  revalidatePath("/catalogo");
  revalidatePath("/pedidos/novo");
  redirect("/catalogo?ok=salvo");
}

export async function saveProductPhoto(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canUseModule(user.id, company.id, "catalogo"))) {
    return { ok: false, error: "Seu usuário não pode mudar o catálogo." };
  }

  const id = parseInteger(formData.get("id"));
  const file = formData.get("photo");
  if (!file || typeof file === "string" || file.size === 0) {
    return { ok: false, error: "Escolha uma imagem." };
  }
  const checked = validateStoredPhoto({ mime: file.type, size: file.size });
  if (!checked.ok) return { ok: false, error: checked.error };

  // R2 quando o binding existe; senão, BLOB no D1 (lib/product-photo-store.js).
  const result = await storeProductPhoto({
    db: await getDB(),
    bucket: await photoBucket(),
    companyId: company.id,
    productId: id,
    bytes: new Uint8Array(await file.arrayBuffer()),
    mime: file.type,
  });
  if (!result.ok) return { ok: false, error: "Produto não encontrado." };

  revalidatePath("/catalogo");
  revalidatePath("/pedidos");
  revalidatePath("/pedidos/novo");
  return { ok: true };
}

export async function removeProductPhoto(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canUseModule(user.id, company.id, "catalogo"))) {
    return { ok: false, error: "Seu usuário não pode mudar o catálogo." };
  }

  const id = parseInteger(formData.get("id"));
  const result = await deleteProductPhoto({
    db: await getDB(),
    bucket: await photoBucket(),
    companyId: company.id,
    productId: id,
  });
  if (!result.ok) return { ok: false, error: "Produto não encontrado." };

  revalidatePath("/catalogo");
  revalidatePath("/pedidos");
  revalidatePath("/pedidos/novo");
  return { ok: true };
}

export async function adjustStock(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  if (!(await canUseModule(user.id, company.id, "catalogo"))) redirect("/catalogo?erro=dono");

  const id = parseInteger(formData.get("id"));
  const delta = parseInteger(formData.get("delta"));
  const product = await get("SELECT id, stock FROM products WHERE id = ? AND company_id = ?", [
    id,
    company.id,
  ]);

  if (!product || delta === 0) redirect("/catalogo?erro=ajuste");
  if (product.stock + delta < 0) redirect("/catalogo?erro=negativo");

  const db = await getDB();
  const statements = stockStatements({
    productId: id,
    delta,
    reason: text(formData.get("reason")) || "Ajuste manual",
    userId: user.id,
  }).map((statement) => db.prepare(statement.sql).bind(...statement.params));

  await db.batch(statements);

  revalidatePath("/catalogo");
  redirect("/catalogo?ok=estoque");
}
