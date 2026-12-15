import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { all, get } from "@/lib/db";
import { brl, formatDate, orderNumber } from "@/lib/format";
import {
  encodeQrMatrix,
  generatePixPayload,
  normalizePixText,
  shouldShowPixForOrder,
} from "@/lib/pix";
import { statusLabel } from "@/lib/status";

const ACCENT = rgb(0.145, 0.388, 0.921);
const TEXT = rgb(0.035, 0.035, 0.059);
const MUTED = rgb(0.322, 0.322, 0.42);
const LINE = rgb(0.898, 0.906, 0.922);
const SOFT = rgb(0.953, 0.957, 0.965);
const BODY = rgb(0.216, 0.255, 0.318);

const LEFT = 50;
const RIGHT = 545;
const WIDTH = 595.28;
const HEIGHT = 841.89;

function fits(font, text, size, maxWidth) {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && font.widthOfTextAtSize(`${value}...`, size) > maxWidth) {
    value = value.slice(0, -1);
  }
  return `${value}...`;
}

function wrapChars(font, text, size, maxWidth, maxLines = 4) {
  const lines = [];
  let rest = String(text ?? "");
  while (rest.length > 0 && lines.length < maxLines) {
    let take = rest.length;
    while (take > 1 && font.widthOfTextAtSize(rest.slice(0, take), size) > maxWidth) {
      take -= 1;
    }
    lines.push(rest.slice(0, take));
    rest = rest.slice(take);
  }
  return lines;
}

function drawQrVector(page, matrix, boxX, boxTop, boxSize) {
  const quiet = 2;
  const cell = boxSize / (matrix.size + quiet * 2);
  const originX = boxX + quiet * cell;
  const originTop = boxTop + quiet * cell;

  // Fundo branco garantido para a zona de silêncio do QR Code.
  page.drawRectangle({
    x: boxX,
    y: HEIGHT - boxTop - boxSize,
    width: boxSize,
    height: boxSize,
    color: rgb(1, 1, 1),
  });

  for (let r = 0; r < matrix.size; r += 1) {
    const row = matrix.modules[r];
    let c = 0;
    while (c < matrix.size) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < matrix.size && row[c]) c += 1;
      const run = c - start;
      const rectTop = originTop + r * cell;
      page.drawRectangle({
        x: originX + start * cell,
        y: HEIGHT - rectTop - cell,
        width: run * cell,
        height: cell + 0.04,
        color: TEXT,
      });
    }
  }
}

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

async function loadPhotos(items, request) {
  const photos = new Map();

  for (const item of items) {
    if (!item.product_id) continue;

    if (item.has_image) {
      const row = await get("SELECT mime, bytes FROM product_images WHERE product_id = ?", [
        item.product_id,
      ]);
      if (row) {
        photos.set(item.product_id, {
          bytes: new Uint8Array(row.bytes),
          type: row.mime || "image/jpeg",
        });
        continue;
      }
    }

    if (item.image_url) {
      const image = await loadStaticImage(item.image_url, request);
      if (image) photos.set(item.product_id, image);
    }
  }

  return photos;
}

async function buildPdf({ order, items, modelo, photos, company }) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([WIDTH, HEIGHT]);

  const embedded = new Map();
  for (const [productId, image] of photos) {
    try {
      const picture = /png/i.test(image.type)
        ? await doc.embedPng(image.bytes)
        : await doc.embedJpg(image.bytes);
      embedded.set(productId, picture);
    } catch {
      // Foto com formato inválido: o pedido segue sem ela.
    }
  }

  const draw = (value, x, top, options = {}) => {
    const { size = 9, useBold = false, color = TEXT, maxWidth, right } = options;
    const font = useBold ? bold : regular;
    const text = maxWidth ? fits(font, value, size, maxWidth) : value;
    const width = font.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: right !== undefined ? right - width : x,
      y: HEIGHT - top - size * 0.75,
      size,
      font,
      color,
    });
  };

  const title = modelo === "orcamento" ? "ORÇAMENTO" : "PEDIDO";

  // Cabeçalho: a logo da empresa do cliente. Sem logo, usa a marca Gumô Flow.
  let logo = null;
  if (company?.logo) {
    try {
      logo = /png/i.test(company.logo.type)
        ? await doc.embedPng(company.logo.bytes)
        : await doc.embedJpg(company.logo.bytes);
    } catch {
      logo = null;
    }
  }

  if (logo) {
    const scale = Math.min(40 / logo.width, 44 / logo.height);
    const logoWidth = logo.width * scale;
    const logoHeight = logo.height * scale;
    page.drawImage(logo, {
      x: LEFT,
      y: HEIGHT - 52 - logoHeight,
      width: logoWidth,
      height: logoHeight,
    });

    const nameX = LEFT + logoWidth + 10;
    if (company.name) {
      draw(company.name, nameX, 70 - logoHeight / 2, {
        size: 13,
        useBold: true,
        maxWidth: RIGHT - nameX - 175,
      });
    }
  } else {
    draw("Gumô Flow", LEFT, 52, { size: 17, useBold: true });
    draw("Vendas, orçamentos e estoque", LEFT, 75, { size: 9, color: MUTED });
  }

  draw(title, 0, 52, { size: 14, useBold: true, color: ACCENT, right: RIGHT });
  draw(`Nº ${orderNumber(order.number)}`, 0, 72, { size: 11, useBold: true, right: RIGHT });
  draw(formatDate(order.created_at), 0, 90, { size: 9, color: MUTED, right: RIGHT });

  page.drawLine({
    start: { x: LEFT, y: HEIGHT - 116 },
    end: { x: RIGHT, y: HEIGHT - 116 },
    thickness: 1,
    color: LINE,
  });

  draw("CLIENTE", LEFT, 132, { size: 8, useBold: true, color: MUTED });
  draw(order.client_name, LEFT, 146, { size: 11, useBold: true, maxWidth: 290 });

  let cursorTop = 168;
  const clientLines = [
    order.client_document ? `CNPJ/CPF: ${order.client_document}` : null,
    order.client_phone ? `Telefone: ${order.client_phone}` : null,
    order.client_address || null,
  ].filter(Boolean);
  for (const line of clientLines) {
    draw(line, LEFT, cursorTop, { size: 9, color: BODY, maxWidth: 290 });
    cursorTop += 11.5;
  }

  page.drawRectangle({
    x: 370,
    y: HEIGHT - 190,
    width: 175,
    height: 58,
    borderColor: LINE,
    borderWidth: 1,
    color: rgb(1, 1, 1),
  });
  draw(modelo === "orcamento" ? "VALIDADE" : "SITUAÇÃO", 384, 142, {
    size: 7.5,
    color: MUTED,
  });
  draw(modelo === "orcamento" ? "7 dias" : statusLabel(order.status), 384, 155, {
    size: 10,
    useBold: true,
    maxWidth: 150,
  });

  let top = Math.max(cursorTop, 205) + 14;

  const anyPhoto = items.some((item) => embedded.has(item.product_id));
  const descX = LEFT + 8 + (anyPhoto ? 28 : 0);
  const descWidth = anyPhoto ? 237 : 265;

  page.drawRectangle({
    x: LEFT,
    y: HEIGHT - top - 22,
    width: RIGHT - LEFT,
    height: 22,
    color: SOFT,
  });
  draw("DESCRIÇÃO", descX, top + 7, { size: 7.5, useBold: true, color: MUTED });
  draw("QTD", 0, top + 7, { size: 7.5, useBold: true, color: MUTED, right: 380 });
  draw("UNITÁRIO", 0, top + 7, { size: 7.5, useBold: true, color: MUTED, right: 465 });
  draw("TOTAL", 0, top + 7, { size: 7.5, useBold: true, color: MUTED, right: 542 });
  top += 22;

  items.forEach((item) => {
    if (top > 700) {
      page = doc.addPage([WIDTH, HEIGHT]);
      top = 60;
    }

    const picture = embedded.get(item.product_id);
    if (picture) {
      page.drawImage(picture, {
        x: LEFT + 6,
        y: HEIGHT - top - 23,
        width: 22,
        height: 22,
      });
    }

    draw(item.description, descX, top + 6, { size: 9, maxWidth: descWidth });
    draw(`${item.quantity} ${item.unit}`, 0, top + 6, { size: 9, right: 380 });
    draw(brl(item.unit_price_cents), 0, top + 6, { size: 9, right: 465 });
    draw(brl(item.unit_price_cents * item.quantity), 0, top + 6, {
      size: 9,
      right: 542,
    });
    top += 24;
    page.drawLine({
      start: { x: LEFT, y: HEIGHT - top },
      end: { x: RIGHT, y: HEIGHT - top },
      thickness: 0.5,
      color: rgb(0.941, 0.945, 0.953),
    });
  });

  top += 8;
  draw("Total", 0, top + 2, { size: 10, color: MUTED, right: 448 });
  draw(brl(order.total_cents), 0, top - 1, { size: 14, useBold: true, right: 542 });

  top += 44;
  draw(
    modelo === "orcamento"
      ? "Orçamento válido por 7 dias. Os preços podem mudar depois deste prazo."
      : "Pedido registrado no sistema. O estoque é reservado na separação.",
    LEFT,
    top,
    { size: 8, color: MUTED, maxWidth: 495 },
  );

  // Bloco de pagamento via Pix (QR Code vetorial + valor + chave + Copia e Cola).
  if (shouldShowPixForOrder(company, order.status)) {
    try {
      const pixPayload = generatePixPayload({
        key: company.pix_key,
        name: company.pix_name || company.name || "LOJA",
        city: company.pix_city || "BRASIL",
        amountCents: Number(order.total_cents || 0),
        txid: `PED${orderNumber(order.number)}`,
      });
      const qrMatrix = encodeQrMatrix(pixPayload);

      const boxHeight = 128;
      top += 18;
      if (top + boxHeight > 740) {
        page = doc.addPage([WIDTH, HEIGHT]);
        top = 56;
      }

      page.drawRectangle({
        x: LEFT,
        y: HEIGHT - top - boxHeight,
        width: RIGHT - LEFT,
        height: boxHeight,
        borderColor: LINE,
        borderWidth: 1,
        color: rgb(1, 1, 1),
      });

      drawQrVector(page, qrMatrix, LEFT + 12, top + 14, 100);

      const infoX = LEFT + 126;
      const infoWidth = RIGHT - infoX - 14;
      const recipientName = normalizePixText(company.pix_name || company.name, 25, "LOJA");
      const recipientCity = normalizePixText(company.pix_city, 15, "BRASIL");

      draw("PAGAMENTO VIA PIX", infoX, top + 16, { size: 8.5, useBold: true, color: ACCENT });
      draw(brl(order.total_cents), 0, top + 14, {
        size: 11.5,
        useBold: true,
        color: TEXT,
        right: RIGHT - 14,
      });

      draw(`Chave Pix: ${String(company.pix_key).trim()}`, infoX, top + 34, {
        size: 8.5,
        color: TEXT,
        maxWidth: infoWidth,
      });
      draw(`Recebedor: ${recipientName} · ${recipientCity}`, infoX, top + 47, {
        size: 8,
        color: MUTED,
        maxWidth: infoWidth,
      });

      draw("Pix Copia e Cola", infoX, top + 64, { size: 7.5, useBold: true, color: MUTED });

      const codeBoxTop = top + 75;
      const codeBoxHeight = 40;
      page.drawRectangle({
        x: infoX,
        y: HEIGHT - codeBoxTop - codeBoxHeight,
        width: infoWidth,
        height: codeBoxHeight,
        borderColor: LINE,
        borderWidth: 0.5,
        color: SOFT,
      });

      const payloadLines = wrapChars(regular, pixPayload, 6.6, infoWidth - 10, 4);
      payloadLines.forEach((line, idx) => {
        draw(line, infoX + 5, codeBoxTop + 6 + idx * 8.5, {
          size: 6.6,
          color: BODY,
        });
      });

      top += boxHeight + 8;
    } catch {
      // Se os dados do Pix estiverem incompletos, o PDF segue sem travar.
    }
  }

  if (top < 710) {
    page.drawLine({
      start: { x: LEFT, y: HEIGHT - 760 },
      end: { x: 240, y: HEIGHT - 760 },
      thickness: 0.7,
      color: rgb(0.82, 0.835, 0.855),
    });
    draw("Assinatura do cliente", LEFT, 764, { size: 8, color: MUTED });
  }

  // Rodapé em todas as páginas: o arquivo foi gerado pelo Gumô Flow.
  const note = "Arquivo gerado pelo Gumô Flow";
  const noteSize = 7.5;
  for (const sheet of doc.getPages()) {
    sheet.drawLine({
      start: { x: LEFT, y: 46 },
      end: { x: RIGHT, y: 46 },
      thickness: 0.5,
      color: LINE,
    });
    const noteWidth = regular.widthOfTextAtSize(note, noteSize);
    sheet.drawText(note, {
      x: (WIDTH - noteWidth) / 2,
      y: 30,
      size: noteSize,
      font: regular,
      color: MUTED,
    });
  }

  return doc.save();
}

// Monta o PDF de um pedido. Quem chama já conferiu a sessão ou o link público.
export async function renderOrderPdf({ orderId, modelo, request }) {
  const order = await get(
    `SELECT o.*, c.name AS client_name, c.document AS client_document,
            c.phone AS client_phone, c.address AS client_address
       FROM orders o
       JOIN clients c ON c.id = o.client_id
      WHERE o.id = ?`,
    [orderId],
  );

  if (!order) return null;

  const items = await all(
    `SELECT i.*, p.image_url,
            EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = i.product_id) AS has_image
       FROM order_items i
       LEFT JOIN products p ON p.id = i.product_id
      WHERE i.order_id = ?
      ORDER BY i.id`,
    [orderId],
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
    `SELECT name, mime, logo, pix_enabled, pix_key, pix_name, pix_city, pix_on_quote
       FROM companies
      WHERE id = ?`,
    [order.company_id],
  );
  const company = {
    name: row?.name || "",
    logo: row?.logo
      ? {
          bytes:
            row.logo instanceof ArrayBuffer ? new Uint8Array(row.logo) : Uint8Array.from(row.logo),
          type: row.mime || "image/png",
        }
      : null,
    pix_enabled: row?.pix_enabled ?? 0,
    pix_key: row?.pix_key ?? "",
    pix_name: row?.pix_name ?? "",
    pix_city: row?.pix_city ?? "",
    pix_on_quote: row?.pix_on_quote ?? 0,
  };

  const pdf = await buildPdf({ order, items, modelo: chosen, photos, company });
  return { pdf, order, modelo: chosen };
}
