// Armazenamento da foto do produto (v1.16.0).
//
// Com o binding R2 `PRODUCT_PHOTOS` presente, os bytes vão para o R2 com chave por
// conteúdo (`empresas/{empresa}/produtos/{produto}/{sha256}.{ext}`) e cache imutável;
// o D1 guarda só os metadados (`product_images.r2_key`, `content_hash`, `size_bytes`).
// Sem o binding (ambiente atual, até o bucket ser criado), continua gravando o BLOB no
// D1 como antes. A leitura entende os dois formatos, então a migração é gradual.
//
// Tudo recebe `db` e `bucket` injetados e filtra por `company_id` (multi-tenant).

export const R2_PHOTO_BINDING = "PRODUCT_PHOTOS";
export const MAX_STORED_PHOTO_BYTES = 950_000; // cabe no limite de 1 MB das Server Actions
// Só JPG/PNG: o PDF comercial (pdf-lib) não embute WebP. O navegador já entrega JPEG
// 1024px otimizado; a IA aceita WebP na entrada (lib/product-ai.js).
export const STORED_PHOTO_TYPES = Object.freeze(["image/jpeg", "image/png"]);
export const PHOTO_CACHE_CONTROL = "private, max-age=31536000, immutable";

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Bucket R2 das fotos, se o binding existir. */
export function getPhotoBucket(env) {
  const bucket = env?.[R2_PHOTO_BINDING];
  return bucket && typeof bucket.put === "function" && typeof bucket.get === "function" ? bucket : null;
}

function toUint8(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (Array.isArray(bytes)) return Uint8Array.from(bytes);
  return new Uint8Array(0);
}

/** ArrayBuffer exato (o D1 aceita ArrayBuffer para BLOB). */
function toArrayBuffer(bytes) {
  const view = toUint8(bytes);
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
}

export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", toUint8(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function photoObjectKey({ companyId, productId, hash, mime }) {
  return `empresas/${Number(companyId)}/produtos/${Number(productId)}/${String(hash).slice(0, 32)}.${EXT[mime] ?? "bin"}`;
}

/** Valida tipo e tamanho da foto final (já reduzida no navegador). */
export function validateStoredPhoto({ mime, size }) {
  if (!STORED_PHOTO_TYPES.includes(mime)) return { ok: false, error: "Use uma imagem JPG ou PNG." };
  if (!size) return { ok: false, error: "Escolha uma imagem." };
  if (size > MAX_STORED_PHOTO_BYTES) return { ok: false, error: "A imagem é muito grande. Use até 950 KB." };
  return { ok: true };
}

async function currentRow(db, companyId, productId) {
  return db
    .prepare(
      `SELECT pi.r2_key, pi.content_hash
         FROM product_images pi
         JOIN products p ON p.id = pi.product_id
        WHERE pi.product_id = ? AND p.company_id = ?`,
    )
    .bind(productId, companyId)
    .first();
}

/**
 * Grava a foto do produto da empresa. → { ok: true, storage: "r2" | "d1", key, hash }
 * | { ok: false, reason: "not_found" }
 */
export async function storeProductPhoto({ db, bucket = null, companyId, productId, bytes, mime }) {
  const product = await db
    .prepare("SELECT id FROM products WHERE id = ? AND company_id = ?")
    .bind(productId, companyId)
    .first();
  if (!product) return { ok: false, reason: "not_found" };

  const data = toUint8(bytes);
  const hash = await sha256Hex(data);
  const previous = await currentRow(db, companyId, productId);

  if (bucket) {
    const key = photoObjectKey({ companyId, productId, hash, mime });
    if (previous?.r2_key !== key) {
      await bucket.put(key, data, {
        httpMetadata: { contentType: mime, cacheControl: PHOTO_CACHE_CONTROL },
        customMetadata: { companyId: String(companyId), productId: String(productId), sha256: hash },
      });
    }
    await db
      .prepare(
        `INSERT INTO product_images (product_id, mime, bytes, r2_key, content_hash, size_bytes, updated_at)
         VALUES (?, ?, X'', ?, ?, ?, datetime('now'))
         ON CONFLICT(product_id) DO UPDATE SET
           mime = excluded.mime, bytes = X'', r2_key = excluded.r2_key,
           content_hash = excluded.content_hash, size_bytes = excluded.size_bytes, updated_at = datetime('now')`,
      )
      .bind(productId, mime, key, hash, data.byteLength)
      .run();
    // A foto anterior sai do bucket depois que o banco já aponta para a nova.
    if (previous?.r2_key && previous.r2_key !== key) {
      try {
        await bucket.delete(previous.r2_key);
      } catch {
        // Objeto órfão não quebra nada; a próxima troca tenta de novo.
      }
    }
    return { ok: true, storage: "r2", key, hash };
  }

  await db
    .prepare(
      `INSERT INTO product_images (product_id, mime, bytes, r2_key, content_hash, size_bytes, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, datetime('now'))
       ON CONFLICT(product_id) DO UPDATE SET
         mime = excluded.mime, bytes = excluded.bytes, r2_key = NULL,
         content_hash = excluded.content_hash, size_bytes = excluded.size_bytes, updated_at = datetime('now')`,
    )
    .bind(productId, mime, toArrayBuffer(data), hash, data.byteLength)
    .run();
  return { ok: true, storage: "d1", key: null, hash };
}

/**
 * Lê a foto (R2 ou D1). → { bytes: Uint8Array, mime, hash, updatedAt } | null
 */
export async function loadProductPhoto({ db, bucket = null, companyId, productId }) {
  const row = await db
    .prepare(
      `SELECT pi.mime, pi.bytes, pi.r2_key, pi.content_hash, pi.updated_at
         FROM product_images pi
         JOIN products p ON p.id = pi.product_id
        WHERE pi.product_id = ? AND p.company_id = ?`,
    )
    .bind(productId, companyId)
    .first();
  if (!row) return null;
  const base = { mime: row.mime || "image/jpeg", hash: row.content_hash || null, updatedAt: row.updated_at };
  if (row.r2_key && bucket) {
    const object = await bucket.get(row.r2_key);
    if (object) return { ...base, bytes: new Uint8Array(await object.arrayBuffer()) };
  }
  const bytes = toUint8(row.bytes);
  return bytes.byteLength > 0 ? { ...base, bytes } : null;
}

/** Várias fotos de uma vez (PDF): uma consulta + leituras no R2 quando preciso. */
export async function loadProductPhotos({ db, bucket = null, companyId, productIds }) {
  const ids = [...new Set(productIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  const photos = new Map();
  for (let start = 0; start < ids.length; start += 90) {
    const chunk = ids.slice(start, start + 90);
    const { results } = await db
      .prepare(
        `SELECT pi.product_id, pi.mime, pi.bytes, pi.r2_key
           FROM product_images pi
           JOIN products p ON p.id = pi.product_id
          WHERE p.company_id = ? AND pi.product_id IN (${chunk.map(() => "?").join(", ")})`,
      )
      .bind(companyId, ...chunk)
      .all();
    for (const row of results ?? []) {
      let bytes = toUint8(row.bytes);
      if (row.r2_key && bucket) {
        const object = await bucket.get(row.r2_key);
        if (object) bytes = new Uint8Array(await object.arrayBuffer());
      }
      if (bytes.byteLength > 0) photos.set(Number(row.product_id), { bytes, type: row.mime || "image/jpeg" });
    }
  }
  return photos;
}

/** Remove a foto (linha no D1 e objeto no R2). → { ok: true } | { ok: false, reason } */
export async function deleteProductPhoto({ db, bucket = null, companyId, productId }) {
  const product = await db
    .prepare("SELECT id FROM products WHERE id = ? AND company_id = ?")
    .bind(productId, companyId)
    .first();
  if (!product) return { ok: false, reason: "not_found" };
  const previous = await currentRow(db, companyId, productId);
  await db.batch([
    db.prepare("DELETE FROM product_images WHERE product_id = ?").bind(productId),
    db.prepare("UPDATE products SET image_url = NULL WHERE id = ? AND company_id = ?").bind(productId, companyId),
  ]);
  if (previous?.r2_key && bucket) {
    try {
      await bucket.delete(previous.r2_key);
    } catch {
      // Órfão inofensivo.
    }
  }
  return { ok: true };
}
