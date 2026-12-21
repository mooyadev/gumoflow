// Catálogo de produtos em PDF (v1.17.0) — layout com pdf-lib, módulo puro.
//
// - Grade limpa em 2 colunas (A4) ou lista horizontal compacta.
// - Card: foto 1:1 em moldura branca, nome, unidade/embalagem, SKU discreto e preço
//   em destaque (no modo cliente, o preço de catálogo aparece riscado quando maior).
// - Capa opcional (logo, nome, WhatsApp, CNPJ) e sumário por categoria com o número
//   real da página (as páginas da frente são inseridas depois do conteúdo).
// - "break-inside: avoid": título de categoria nunca fica sozinho no pé da página e
//   nenhum card é cortado.
//
// Retorna { bytes, pageCount, frontPages, placements, categoryPages } — `placements`
// (página, posição e tamanho de cada card) existe para o teste de layout.

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatCpfOrCnpj } from "./cnpj-format.js";
import { brl } from "./format.js";
import { CATALOG_METRICS, estimateTocPages, groupByCategory, packagingLine } from "./catalog-export.js";
import { ellipsize, makeSafe, PAGE, roundedRectPath, wrapWords } from "./order-pdf-layout.js";

const M = 40;
const LEFT = M;
const RIGHT = PAGE.width - M;
const CONTENT = RIGHT - LEFT;
const TOP = 34;
const FOOTER_Y = PAGE.height - 30;
// Medidas compartilhadas com a prévia da tela (lib/catalog-export.js).
export const BOTTOM = CATALOG_METRICS.bottom; // último ponto útil para conteúdo
export const GRID = CATALOG_METRICS.grid;
export const LIST = CATALOG_METRICS.list;
const CATEGORY_H = CATALOG_METRICS.categoryH;
const TOC_ROW = CATALOG_METRICS.tocRow;

const hex = (value) => {
  const n = Number.parseInt(value.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

// Paleta oficial v2.7.
const C = {
  ink: hex("#09090F"),
  body: hex("#3A3A4D"),
  muted: hex("#52526B"),
  line: hex("#E5E7EB"),
  soft: hex("#F7F8FC"),
  white: rgb(1, 1, 1),
  accent: hex("#2563EB"),
  accentSoft: hex("#EEF4FF"),
};

function formatPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return String(value ?? "").trim();
}

function initials(name) {
  return (
    String(name || "?")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "?"
  );
}

/**
 * data = {
 *   company: { name, cnpj, whatsapp, logo: { bytes, type } | null },
 *   products: [{ id, name, code, sku, category, unit, pack_multiple, min_qty, priceCents, listPriceCents }],
 *   photos: Map(id → { bytes, type }),
 *   options: { priceMode, layout, cover, toc },
 *   clientName, generatedAt: "DD/MM/AAAA"
 * }
 */
export async function buildCatalogPdf({ company = {}, products = [], photos = new Map(), options = {}, clientName = "", generatedAt = "" }) {
  const doc = await PDFDocument.create();
  const companyLabel = String(company.name || "").trim() || "Gumô Flow";
  doc.setTitle(`Catálogo de produtos - ${companyLabel}`);
  doc.setProducer("Gumô Flow");
  doc.setCreator("Gumô Flow");

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = makeSafe(regular);
  const layout = options.layout === "lista" ? "lista" : "grade";
  const priceMode = options.priceMode ?? "padrao";

  const embedded = new Map();
  for (const [productId, image] of photos ?? new Map()) {
    try {
      embedded.set(Number(productId), /png/i.test(image.type) ? await doc.embedPng(image.bytes) : await doc.embedJpg(image.bytes));
    } catch {
      // Foto inválida: o card usa as iniciais.
    }
  }
  let logo = null;
  if (company.logo?.bytes) {
    try {
      logo = /png/i.test(company.logo.type) ? await doc.embedPng(company.logo.bytes) : await doc.embedJpg(company.logo.bytes);
    } catch {
      logo = null;
    }
  }

  let page;
  let top;
  const text = (value, x, y, { size = 9, font = regular, color = C.ink, maxWidth, align = "left" } = {}) => {
    let content = safe(value);
    if (maxWidth) content = ellipsize(font, content, size, maxWidth);
    const width = font.widthOfTextAtSize(content, size);
    const drawX = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
    page.drawText(content, { x: drawX, y: PAGE.height - y - size * 0.76, size, font, color });
    return width;
  };
  const rect = (x, y, width, height, { fill, border, radius = 0, borderWidth = 0.8 } = {}) => {
    if (radius > 0) {
      page.drawSvgPath(roundedRectPath(width, height, radius), {
        x,
        y: PAGE.height - y,
        color: fill,
        borderColor: border,
        borderWidth: border ? borderWidth : 0,
      });
    } else {
      page.drawRectangle({ x, y: PAGE.height - y - height, width, height, color: fill, borderColor: border, borderWidth: border ? borderWidth : 0 });
    }
  };
  const hline = (y, x1 = LEFT, x2 = RIGHT, color = C.line) =>
    page.drawLine({ start: { x: x1, y: PAGE.height - y }, end: { x: x2, y: PAGE.height - y }, thickness: 0.7, color });

  // Foto 1:1 contida numa moldura branca (sem distorcer).
  const photo = (product, x, y, size) => {
    rect(x, y, size, size, { fill: C.white, border: C.line, radius: 6 });
    const image = embedded.get(Number(product.id));
    if (image) {
      const inner = size - 6;
      const scale = Math.min(inner / image.width, inner / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      page.drawImage(image, { x: x + (size - w) / 2, y: PAGE.height - y - (size + h) / 2, width: w, height: h });
    } else {
      text(initials(product.name), x + size / 2, y + size / 2 - size * 0.12, { size: size * 0.26, font: bold, color: C.muted, align: "center" });
    }
  };

  const subtitle =
    priceMode === "cliente" && clientName
      ? `Tabela de preços: ${clientName}`
      : priceMode === "nenhum"
        ? "Catálogo para consulta"
        : "Catálogo de produtos";

  // ---- Conteúdo (as páginas da frente entram depois, no início) -------------
  const contentPages = [];
  const placements = [];
  const categoryStart = [];

  function newContentPage() {
    page = doc.addPage([PAGE.width, PAGE.height]);
    contentPages.push(page);
    rect(0, 0, PAGE.width, 5, { fill: C.accent });
    top = TOP;
    text(companyLabel, LEFT, top, { size: 10.5, font: bold, maxWidth: CONTENT / 2 });
    text(subtitle, RIGHT, top + 1, { size: 8.5, color: C.muted, align: "right", maxWidth: CONTENT / 2 - 10 });
    top += 18;
    hline(top);
    top += 16;
  }
  const ensure = (height) => {
    if (top + height > BOTTOM) newContentPage();
  };

  function priceBlock(product, xRight, y, size) {
    const label = product.priceCents === null || product.priceCents === undefined ? "Sob consulta" : brl(product.priceCents);
    const isConsult = label === "Sob consulta";
    text(label, xRight, y, { size: isConsult ? size * 0.72 : size, font: bold, color: isConsult ? C.muted : C.accent, align: "right" });
    if (!isConsult && product.listPriceCents) {
      const struck = brl(product.listPriceCents);
      const w = text(struck, xRight, y - 10, { size: 7.5, color: C.muted, align: "right" });
      page.drawLine({
        start: { x: xRight - w, y: PAGE.height - (y - 10) - 3 },
        end: { x: xRight, y: PAGE.height - (y - 10) - 3 },
        thickness: 0.6,
        color: C.muted,
      });
    }
  }

  function gridCard(product, x, y, w) {
    const { cardH, photo: size, pad } = GRID;
    rect(x, y, w, cardH, { fill: C.white, border: C.line, radius: 8 });
    photo(product, x + pad, y + pad + (cardH - 2 * pad - size) / 2, size);
    const tx = x + pad + size + 12;
    const tw = x + w - pad - tx;
    let ty = y + pad + 2;
    const nameLines = wrapWords(bold, safe(product.name), 9.8, tw, 3);
    for (const line of nameLines) {
      text(line, tx, ty, { size: 9.8, font: bold });
      ty += 12;
    }
    ty += 2;
    for (const line of wrapWords(regular, safe(packagingLine(product)), 7.6, tw, 2)) {
      text(line, tx, ty, { size: 7.6, color: C.body });
      ty += 9.5;
    }
    const ref = product.sku ? `SKU ${product.sku}` : product.code ? `Cód. ${product.code}` : "";
    if (ref) text(ref, tx, ty + 1, { size: 6.8, color: C.muted, maxWidth: tw });
    priceBlock(product, x + w - pad, y + cardH - pad - 15, 13.5);
  }

  function listRow(product, y) {
    const { rowH, thumb } = LIST;
    rect(LEFT, y, CONTENT, rowH, { fill: C.white, border: C.line, radius: 6 });
    photo(product, LEFT + 6, y + (rowH - thumb) / 2, thumb);
    const tx = LEFT + 6 + thumb + 10;
    const priceW = 110;
    const tw = RIGHT - priceW - 10 - tx;
    text(product.name, tx, y + 10, { size: 9.5, font: bold, maxWidth: tw });
    const ref = product.sku ? `SKU ${product.sku}` : product.code ? `Cód. ${product.code}` : "";
    text([packagingLine(product), ref].filter(Boolean).join(" · "), tx, y + 26, { size: 7.4, color: C.muted, maxWidth: tw });
    priceBlock(product, RIGHT - 10, y + (product.listPriceCents ? 22 : 18), 11.5);
  }

  const groups = groupByCategory(products);
  newContentPage();
  if (groups.length === 0) {
    text("Nenhum produto com os filtros escolhidos.", LEFT, top, { size: 11, color: C.muted });
  }
  for (const group of groups) {
    const firstBlock = layout === "grade" ? GRID.cardH : LIST.rowH;
    ensure(CATEGORY_H + firstBlock); // título nunca fica sozinho no pé da página
    categoryStart.push({ name: group.name, count: group.products.length, contentIndex: contentPages.length - 1 });
    text(group.name, LEFT, top + 4, { size: 12.5, font: bold, maxWidth: CONTENT - 80 });
    text(`${group.products.length} ${group.products.length === 1 ? "item" : "itens"}`, RIGHT, top + 6, {
      size: 8,
      color: C.muted,
      align: "right",
    });
    rect(LEFT, top + 20, 28, 2.2, { fill: C.accent });
    top += CATEGORY_H;

    if (layout === "grade") {
      const w = (CONTENT - GRID.gap) / 2;
      for (let i = 0; i < group.products.length; i += 2) {
        ensure(GRID.cardH);
        for (let col = 0; col < 2 && i + col < group.products.length; col += 1) {
          const product = group.products[i + col];
          const x = LEFT + col * (w + GRID.gap);
          gridCard(product, x, top, w);
          placements.push({ productId: Number(product.id), contentIndex: contentPages.length - 1, x, y: top, w, h: GRID.cardH });
        }
        top += GRID.cardH + GRID.rowGap;
      }
    } else {
      for (const product of group.products) {
        ensure(LIST.rowH);
        listRow(product, top);
        placements.push({ productId: Number(product.id), contentIndex: contentPages.length - 1, x: LEFT, y: top, w: CONTENT, h: LIST.rowH });
        top += LIST.rowH + LIST.gap;
      }
    }
    top += CATALOG_METRICS.categoryGap;
  }

  // ---- Páginas da frente ------------------------------------------------------
  const tocRowsFirst = Math.floor((BOTTOM - 120) / TOC_ROW);
  const tocRowsNext = Math.floor((BOTTOM - TOP - 40) / TOC_ROW);
  const tocPages = options.toc === false ? 0 : estimateTocPages(groups.length);
  const frontPages = (options.cover === false ? 0 : 1) + tocPages;
  const categoryPages = categoryStart.map((c) => ({ name: c.name, count: c.count, page: frontPages + c.contentIndex + 1 }));
  let insertAt = 0;

  if (options.cover !== false) {
    page = doc.insertPage(insertAt, [PAGE.width, PAGE.height]);
    insertAt += 1;
    rect(0, 0, PAGE.width, 8, { fill: C.accent });
    let y = 150;
    if (logo) {
      const scale = Math.min(180 / logo.width, 120 / logo.height);
      const w = logo.width * scale;
      const h = logo.height * scale;
      page.drawImage(logo, { x: (PAGE.width - w) / 2, y: PAGE.height - y - h, width: w, height: h });
      y += h + 34;
    } else {
      rect(PAGE.width / 2 - 44, y, 88, 88, { fill: C.accentSoft, radius: 20 });
      text(initials(companyLabel), PAGE.width / 2, y + 30, { size: 30, font: bold, color: C.accent, align: "center" });
      y += 122;
    }
    for (const line of wrapWords(bold, safe(companyLabel), 26, CONTENT - 40, 2)) {
      text(line, PAGE.width / 2, y, { size: 26, font: bold, align: "center" });
      y += 32;
    }
    y += 6;
    text(subtitle.toUpperCase(), PAGE.width / 2, y, { size: 11, font: bold, color: C.accent, align: "center", maxWidth: CONTENT });
    y += 34;
    const stats = `${products.length} ${products.length === 1 ? "produto" : "produtos"} · ${groups.length} ${
      groups.length === 1 ? "categoria" : "categorias"
    }${generatedAt ? ` · atualizado em ${generatedAt}` : ""}`;
    text(stats, PAGE.width / 2, y, { size: 10, color: C.body, align: "center" });

    // Contato no rodapé da capa.
    const contact = [];
    if (company.whatsapp) contact.push(`WhatsApp ${formatPhone(company.whatsapp)}`);
    if (company.cnpj) contact.push(`CNPJ ${formatCpfOrCnpj(company.cnpj)}`);
    const boxTop = PAGE.height - 170;
    rect(LEFT + 60, boxTop, CONTENT - 120, 74, { fill: C.soft, radius: 12 });
    text("Pedidos e orçamentos", PAGE.width / 2, boxTop + 16, { size: 8, font: bold, color: C.muted, align: "center" });
    text(contact[0] ?? companyLabel, PAGE.width / 2, boxTop + 32, { size: 14, font: bold, color: C.ink, align: "center", maxWidth: CONTENT - 140 });
    if (contact[1]) text(contact[1], PAGE.width / 2, boxTop + 52, { size: 8.5, color: C.muted, align: "center" });
    if (priceMode !== "nenhum") {
      text("Preços sujeitos a alteração sem aviso prévio.", PAGE.width / 2, PAGE.height - 70, { size: 7.5, color: C.muted, align: "center" });
    }
  }

  if (tocPages > 0) {
    let row = 0;
    for (let p = 0; p < tocPages; p += 1) {
      page = doc.insertPage(insertAt, [PAGE.width, PAGE.height]);
      insertAt += 1;
      rect(0, 0, PAGE.width, 5, { fill: C.accent });
      let y = TOP;
      if (p === 0) {
        text("Sumário", LEFT, y + 30, { size: 22, font: bold });
        text(`${products.length} produtos em ${groups.length} ${groups.length === 1 ? "categoria" : "categorias"}`, LEFT, y + 60, {
          size: 9,
          color: C.muted,
        });
        y += 90;
      } else {
        text("Sumário (continuação)", LEFT, y, { size: 11, font: bold });
        y += 30;
      }
      const limit = p === 0 ? tocRowsFirst : tocRowsNext;
      for (let i = 0; i < limit && row < categoryPages.length; i += 1, row += 1) {
        const item = categoryPages[row];
        const pageLabel = String(item.page);
        const countLabel = `${item.count} ${item.count === 1 ? "item" : "itens"}`;
        const nameW = text(item.name, LEFT, y, { size: 10.5, font: bold, maxWidth: CONTENT - 150 });
        const countW = text(countLabel, LEFT + nameW + 8, y + 1.5, { size: 8, color: C.muted });
        const pageW = text(pageLabel, RIGHT, y, { size: 10.5, font: bold, color: C.accent, align: "right" });
        // Pontilhado entre o nome e a página.
        const from = LEFT + nameW + 8 + countW + 8;
        const to = RIGHT - pageW - 8;
        for (let dx = from; dx < to; dx += 4) {
          page.drawCircle({ x: dx, y: PAGE.height - y - 7, size: 0.5, color: C.line });
        }
        y += TOC_ROW;
      }
    }
  }

  // ---- Rodapé (todas as páginas menos a capa) ---------------------------------
  const pages = doc.getPages();
  const total = pages.length;
  pages.forEach((current, index) => {
    if (options.cover !== false && index === 0) return;
    page = current;
    hline(FOOTER_Y - 8, LEFT, RIGHT, C.line);
    const left = priceMode === "nenhum" ? `${companyLabel} · preços sob consulta` : `${companyLabel} · preços sujeitos a alteração`;
    text(`${left}${generatedAt ? ` · ${generatedAt}` : ""}`, LEFT, FOOTER_Y, { size: 7, color: C.muted, maxWidth: CONTENT - 90 });
    text(`Página ${index + 1} de ${total}`, RIGHT, FOOTER_Y, { size: 7, color: C.muted, align: "right" });
  });

  const bytes = await doc.save({ useObjectStreams: true });
  return {
    bytes,
    pageCount: total,
    frontPages,
    categoryPages,
    placements: placements.map((p) => ({ ...p, page: frontPages + p.contentIndex + 1 })),
  };
}
