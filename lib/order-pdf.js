import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { all, get } from "@/lib/db";
import { buildCommercialPdf } from "@/lib/order-pdf-layout";

// Lê uma foto do catálogo de exemplo (arquivo em public/) no Worker ou no Node.
async function loadStaticImage(url, request) {
  try {
    const { env } = await getCloudflareContext({ async: true });
    if (env?.ASSETS) {
      const response = await env.ASSETS.fetch(new URL(url, request.url));
      if (response.ok) {
        return {
          bytes: new Uint8Array(await response.arrayBuffer()),
          type: response.headers.get("content-type") || "image/jpeg",
        };
      }
    }
  } catch {
    // Segue para o sistema de arquivos.
  }

  try {
    const file = await readFile(path.join(process.cwd(), "public", url.replace(/^\//, "")));
    return {
      bytes: new Uint8Array(file),
      type: url.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
    };
  } catch {
    return null;
  }
}

// Fotos dos itens: uploads (product_images) em uma consulta; o resto vem de public/.
async function loadPhotos(items, request) {
  const photos = new Map();
  const ids = [...new Set(items.filter((item) => item.has_image && item.product_id).map((item) => Number(item.product_id)))];
  for (let start = 0; start < ids.length; start += 90) {
    const chunk = ids.slice(start, start + 90);
    const rows = await all(
      `SELECT product_id, mime, bytes FROM product_images WHERE product_id IN (${chunk.map(() => "?").join(", ")})`,
      chunk,
    );
    for (const row of rows) {
      photos.set(Number(row.product_id), { bytes: new Uint8Array(row.bytes), type: row.mime || "image/jpeg" });
    }
  }

  for (const item of items) {
    const id = Number(item.product_id);
    if (!id || photos.has(id) || !item.image_url) continue;
    const image = await loadStaticImage(item.image_url, request);
    if (image) photos.set(id, image);
  }
  return photos;
}

// Monta o PDF de um pedido. Quem chama já conferiu a sessão ou o link público.
export async function renderOrderPdf({ orderId, modelo, request }) {
  const order = await get(
    `SELECT o.*, c.name AS client_name, c.document AS client_document,
            c.phone AS client_phone, c.address AS client_address,
            c.inscricao_estadual AS client_ie, c.ponto_referencia AS client_reference
       FROM orders o
       JOIN clients c ON c.id = o.client_id AND c.company_id = o.company_id
      WHERE o.id = ?`,
    [orderId],
  );
  if (!order) return null;

  const items = await all(
    `SELECT i.*, p.image_url, p.sku, p.marca, p.code,
            EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = i.product_id) AS has_image
       FROM order_items i
       LEFT JOIN products p ON p.id = i.product_id AND p.company_id = ?
      WHERE i.order_id = ?
      ORDER BY i.id`,
    [order.company_id, orderId],
  );

  const chosen =
    modelo === "pedido" || modelo === "orcamento"
      ? modelo
      : order.status === "orcamento"
        ? "orcamento"
        : "pedido";

  const photos = await loadPhotos(items, request);

  // Usa a empresa que criou o pedido, não a empresa ativa agora.
  const row = await get(
    `SELECT name, cnpj, mime, logo, pix_enabled, pix_key, pix_name, pix_city, pix_on_quote
       FROM companies
      WHERE id = ?`,
    [order.company_id],
  );
  const company = {
    name: row?.name || "",
    cnpj: row?.cnpj || "",
    logo: row?.logo
      ? {
          bytes: row.logo instanceof ArrayBuffer ? new Uint8Array(row.logo) : Uint8Array.from(row.logo),
          type: row.mime || "image/png",
        }
      : null,
    pix_enabled: row?.pix_enabled ?? 0,
    pix_key: row?.pix_key ?? "",
    pix_name: row?.pix_name ?? "",
    pix_city: row?.pix_city ?? "",
    pix_on_quote: row?.pix_on_quote ?? 0,
  };

  const { bytes } = await buildCommercialPdf({ modelo: chosen, order, items, company, photos });
  return { pdf: bytes, order, modelo: chosen };
}
