// PDF comercial do Gumô Flow (orçamento e pedido) — v1.14.0.
//
// Identidade editorial própria: faixa de acento no topo, cabeçalho com a empresa à
// esquerda e o documento à direita, faixa de metadados, cartão do cliente, itens em
// blocos horizontais com miniatura 68×68 (fundo branco, borda suave, imagem contida),
// totais, observações, Pix opcional e assinaturas.
//
// Paginação "break-inside: avoid": cada bloco (item, totais, Pix, assinaturas) mede a
// própria altura antes de desenhar e, se não couber, vai inteiro para a página seguinte.
//
// Módulo puro (pdf-lib + helpers relativos): recebe os dados já carregados, para rodar
// igual no Worker e nos testes em Node.

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatCpfOrCnpj } from "./cnpj-format.js";
import { brl, formatDate, orderNumber } from "./format.js";
import { computeDocumentTotals, formatIsoDateBr, quoteValidUntil } from "./order-commercial.js";
import { encodeQrMatrix, generatePixPayload, normalizePixText, shouldShowPixForOrder } from "./pix.js";
import { allowsPixQr, paymentTermsSummary } from "./payment-terms.js";
import { statusLabel } from "./status.js";

// A4 em pontos.
export const PAGE = Object.freeze({ width: 595.28, height: 841.89 });
const M = 40; // margem lateral
const LEFT = M;
const RIGHT = PAGE.width - M;
const CONTENT = RIGHT - LEFT;
const TOP_FIRST = 36;
const TOP_NEXT = 34;
const FOOTER_TOP = PAGE.height - 44; // topo da área do rodapé
const BOTTOM = FOOTER_TOP - 12; // último ponto útil para conteúdo

export const THUMB = 68;
const CARD_PAD = 10;
const CARD_GAP = 8;

const hex = (value) => {
  const n = Number.parseInt(value.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

// Paleta oficial v2.7 (tinta #09090F sobre branco; acento Gumô Flow #2563EB).
const C = {
  ink: hex("#09090F"),
  body: hex("#3A3A4D"),
  muted: hex("#52526B"),
  line: hex("#E5E7EB"),
  lineSoft: hex("#EEF0F6"),
  soft: hex("#F7F8FC"),
  white: rgb(1, 1, 1),
  accent: hex("#2563EB"),
  accentSoft: hex("#EEF4FF"),
  ok: hex("#047857"),
};

// Colunas numéricas (bordas direitas) do bloco de item.
const COL = {
  subtotal: RIGHT - CARD_PAD, // ~80 pt
  discount: RIGHT - CARD_PAD - 86, // ~54 pt
  unit: RIGHT - CARD_PAD - 86 - 60, // ~60 pt
  qty: RIGHT - CARD_PAD - 86 - 60 - 66, // ~30 pt
};
const TEXT_X = LEFT + CARD_PAD + THUMB + 12;
const TEXT_W = COL.qty - 36 - TEXT_X;

// ---------------------------------------------------------------------------
// Texto: Helvetica padrão (WinAnsi). Caracteres fora dela viram equivalentes ou somem.
// ---------------------------------------------------------------------------
const REPLACEMENTS = { "\u2212": "-", "\u2013": "-", "\u00a0": " ", "\u2192": "->", "\u2009": " " };

export function makeSafe(font) {
  const cache = new Map();
  return (value) => {
    let out = "";
    let removed = false;
    for (const raw of String(value ?? "").replace(/[\r\t]/g, " ")) {
      const ch = REPLACEMENTS[raw] ?? raw;
      if (!cache.has(ch)) {
        try {
          font.widthOfTextAtSize(ch, 10);
          cache.set(ch, true);
        } catch {
          cache.set(ch, false);
        }
      }
      if (cache.get(ch)) out += ch;
      else removed = true;
    }
    // Emoji e afins removidos não deixam espaço sobrando antes da pontuação.
    return removed ? out.replace(/\s+([.,;:!?])/g, "$1").replace(/ {2,}/g, " ").trim() : out;
  };
}

export function ellipsize(font, text, size, maxWidth) {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && font.widthOfTextAtSize(`${value}...`, size) > maxWidth) value = value.slice(0, -1);
  return `${value.trimEnd()}...`;
}

/** Quebra por palavras (e palavras longas por caractere); excedente vira "...". */
export function wrapWords(font, text, size, maxWidth, maxLines = 3) {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  const push = (value) => lines.push(value);
  for (let word of words) {
    while (font.widthOfTextAtSize(word, size) > maxWidth) {
      let take = word.length;
      while (take > 1 && font.widthOfTextAtSize(word.slice(0, take), size) > maxWidth) take -= 1;
      if (line) {
        push(line);
        line = "";
      }
      push(word.slice(0, take));
      word = word.slice(take);
    }
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate;
    else {
      push(line);
      line = word;
    }
  }
  if (line) push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(font, `${kept[maxLines - 1]} ${lines[maxLines]}`, size, maxWidth);
  return kept;
}

export function roundedRectPath(width, height, r) {
  const radius = Math.max(0, Math.min(r, width / 2, height / 2));
  return [
    `M ${radius} 0`,
    `L ${width - radius} 0`,
    `A ${radius} ${radius} 0 0 1 ${width} ${radius}`,
    `L ${width} ${height - radius}`,
    `A ${radius} ${radius} 0 0 1 ${width - radius} ${height}`,
    `L ${radius} ${height}`,
    `A ${radius} ${radius} 0 0 1 0 ${height - radius}`,
    `L 0 ${radius}`,
    `A ${radius} ${radius} 0 0 1 ${radius} 0`,
    "Z",
  ].join(" ");
}

function drawQrVector(page, matrix, boxX, boxTop, boxSize) {
  const quiet = 2;
  const cell = boxSize / (matrix.size + quiet * 2);
  const originX = boxX + quiet * cell;
  const originTop = boxTop + quiet * cell;
  page.drawRectangle({ x: boxX, y: PAGE.height - boxTop - boxSize, width: boxSize, height: boxSize, color: C.white });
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
      page.drawRectangle({
        x: originX + start * cell,
        y: PAGE.height - (originTop + r * cell) - cell,
        width: (c - start) * cell,
        height: cell + 0.04,
        color: C.ink,
      });
    }
  }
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

function pctText(value) {
  return `${Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

// ---------------------------------------------------------------------------
// Documento
// ---------------------------------------------------------------------------

/**
 * Monta o PDF.
 * data = {
 *   modelo: "orcamento" | "pedido",
 *   order: { number, status, created_at, valid_until, total_cents, frete_cents, servicos_cents,
 *            observacoes, client_name, client_document, client_ie, client_address,
 *            client_reference, client_phone },
 *   items: [{ product_id, description, unit, quantity, unit_price_cents, list_price_cents,
 *             price_source, discount_pct, sku, marca, code }],
 *   company: { name, cnpj, logo: { bytes, type } | null, pix_* },
 *   photos: Map(product_id → { bytes, type }),
 * }
 * Retorna { bytes, pageCount }.
 */
export async function buildCommercialPdf({ modelo, order, items, company = {}, photos = new Map() }) {
  const doc = await PDFDocument.create();
  const isQuote = modelo === "orcamento";
  const docTitle = isQuote ? "Orçamento" : "Pedido";
  doc.setTitle(`${docTitle} ${orderNumber(order.number)}${company.name ? ` - ${company.name}` : ""}`);
  doc.setProducer("Gumô Flow");
  doc.setCreator("Gumô Flow");

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = makeSafe(regular);

  const embedded = new Map();
  for (const [productId, image] of photos ?? new Map()) {
    try {
      embedded.set(
        Number(productId),
        /png/i.test(image.type) ? await doc.embedPng(image.bytes) : await doc.embedJpg(image.bytes),
      );
    } catch {
      // Foto inválida: o item usa o selo com as iniciais.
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
      page.drawRectangle({
        x,
        y: PAGE.height - y - height,
        width,
        height,
        color: fill,
        borderColor: border,
        borderWidth: border ? borderWidth : 0,
      });
    }
  };
  const hline = (y, x1 = LEFT, x2 = RIGHT, color = C.line, thickness = 0.7) =>
    page.drawLine({ start: { x: x1, y: PAGE.height - y }, end: { x: x2, y: PAGE.height - y }, thickness, color });
  const label = (value, x, y, options = {}) => text(value.toUpperCase(), x, y, { size: 6.8, font: bold, color: C.muted, ...options });

  const validUntil = quoteValidUntil(order);
  const totals = computeDocumentTotals(items, {
    freteCents: order.frete_cents,
    servicosCents: order.servicos_cents,
  });
  const companyName = safe(company.name || "") || "Gumô Flow";

  function columnHeaders() {
    label(`Itens (${items.length})`, LEFT, top);
    label("Qtd", COL.qty, top, { align: "right" });
    label("Unitário", COL.unit, top, { align: "right" });
    label("Desconto", COL.discount, top, { align: "right" });
    label("Subtotal", COL.subtotal, top, { align: "right" });
    top += 14;
  }

  function newPage({ continuation }) {
    page = doc.addPage([PAGE.width, PAGE.height]);
    // Faixa de acento do Gumô Flow no topo de todas as páginas.
    rect(0, 0, PAGE.width, 5, { fill: C.accent });
    if (!continuation) {
      top = TOP_FIRST;
      return;
    }
    top = TOP_NEXT;
    text(companyName, LEFT, top, { size: 9.5, font: bold, maxWidth: 300 });
    text(`${docTitle} nº ${orderNumber(order.number)} · continuação`, RIGHT, top + 0.5, {
      size: 8.5,
      color: C.muted,
      align: "right",
    });
    top += 18;
    hline(top);
    top += 14;
  }

  /** Garante espaço para um bloco inteiro; se não couber, abre nova página. */
  function ensure(height, { withHeaders = false } = {}) {
    if (top + height <= BOTTOM) return;
    newPage({ continuation: true });
    if (withHeaders) columnHeaders();
  }

  // ---- Página 1: cabeçalho -------------------------------------------------
  newPage({ continuation: false });
  let brandX = LEFT;
  if (logo) {
    const scale = Math.min(56 / logo.width, 48 / logo.height);
    const w = logo.width * scale;
    const h = logo.height * scale;
    page.drawImage(logo, { x: LEFT, y: PAGE.height - top - h, width: w, height: h });
    brandX = LEFT + w + 12;
  }
  text(companyName, brandX, top + 4, { size: 15, font: bold, maxWidth: 300 - (brandX - LEFT) });
  const companyLines = [];
  if (company.cnpj) companyLines.push(`CNPJ ${formatCpfOrCnpj(company.cnpj)}`);
  if (!company.name) companyLines.push("Vendas, orçamentos e estoque");
  companyLines.forEach((line, index) => {
    text(line, brandX, top + 24 + index * 11, { size: 8.5, color: C.muted, maxWidth: 300 - (brandX - LEFT) });
  });

  // Documento à direita: selo do tipo + número.
  const pillText = docTitle.toUpperCase();
  const pillW = bold.widthOfTextAtSize(pillText, 7.5) + 16;
  rect(RIGHT - pillW, top, pillW, 16, { fill: C.accentSoft, radius: 8 });
  text(pillText, RIGHT - pillW / 2, top + 4.5, { size: 7.5, font: bold, color: C.accent, align: "center" });
  text(`Nº ${orderNumber(order.number)}`, RIGHT, top + 22, { size: 20, font: bold, align: "right" });
  top += 62;

  // ---- Faixa de metadados --------------------------------------------------
  const meta = [
    ["Emissão", formatDate(order.created_at)],
    isQuote ? ["Válido até", formatIsoDateBr(validUntil)] : ["Situação", statusLabel(order.status)],
    ["Itens", String(items.length)],
    ["Total", brl(order.total_cents)],
  ];
  rect(LEFT, top, CONTENT, 40, { fill: C.soft, radius: 8 });
  const cellW = CONTENT / meta.length;
  meta.forEach(([key, value], index) => {
    const x = LEFT + 14 + index * cellW;
    if (index > 0) page.drawLine({
      start: { x: LEFT + index * cellW, y: PAGE.height - top - 9 },
      end: { x: LEFT + index * cellW, y: PAGE.height - top - 31 },
      thickness: 0.7,
      color: C.line,
    });
    label(key, x, top + 9);
    text(value, x, top + 21, { size: 10.5, font: bold, maxWidth: cellW - 22, color: index === 3 ? C.accent : C.ink });
  });
  top += 54;

  // ---- Cliente -------------------------------------------------------------
  const fields = [
    ["CNPJ/CPF", order.client_document ? formatCpfOrCnpj(order.client_document) : ""],
    ["Inscrição estadual", order.client_ie],
    ["Contato", order.client_phone],
  ].filter(([, value]) => String(value ?? "").trim());
  const fullFields = [
    ["Endereço", order.client_address],
    ["Ponto de referência", order.client_reference],
  ].filter(([, value]) => String(value ?? "").trim());
  const fullLines = fullFields.map(([key, value]) => [key, wrapWords(regular, safe(value), 8.8, CONTENT - 130, 2)]);
  const clientHeight =
    46 + (fields.length ? 24 : 0) + fullLines.reduce((sum, [, lines]) => sum + 6 + lines.length * 11.5, 0) + 4;
  rect(LEFT, top, CONTENT, clientHeight, { border: C.line, radius: 8, fill: C.white });
  label("Cliente", LEFT + 14, top + 12);
  text(order.client_name || "", LEFT + 14, top + 24, { size: 12, font: bold, maxWidth: CONTENT - 28 });
  let clientTop = top + 46;
  if (fields.length) {
    const fieldW = (CONTENT - 28) / 3;
    fields.forEach(([key, value], index) => {
      const x = LEFT + 14 + index * fieldW;
      label(key, x, clientTop);
      text(value, x, clientTop + 10, { size: 8.8, color: C.body, maxWidth: fieldW - 10 });
    });
    clientTop += 24;
  }
  for (const [key, lines] of fullLines) {
    clientTop += 6;
    label(key, LEFT + 14, clientTop + 1);
    lines.forEach((line, index) => text(line, LEFT + 116, clientTop + index * 11.5, { size: 8.8, color: C.body }));
    clientTop += lines.length * 11.5;
  }
  top += clientHeight + 20;

  // ---- Itens ---------------------------------------------------------------
  ensure(14 + THUMB + CARD_PAD * 2);
  columnHeaders();

  for (const item of items) {
    const nameLines = wrapWords(bold, safe(item.description), 10.5, TEXT_W, 3);
    const metaParts = [
      item.sku ? `SKU ${item.sku}` : item.code ? `Cód. ${item.code}` : "",
      item.marca || "",
      `Unidade: ${item.unit || "un"}`,
    ].filter(Boolean);
    const metaLines = wrapWords(regular, safe(metaParts.join("  ·  ")), 7.8, TEXT_W, 2);
    const textHeight = nameLines.length * 13 + 4 + metaLines.length * 10;
    const cardHeight = Math.max(THUMB, textHeight) + CARD_PAD * 2;

    ensure(cardHeight, { withHeaders: true });

    rect(LEFT, top, CONTENT, cardHeight, { border: C.lineSoft, radius: 8, fill: C.white });

    // Miniatura 68×68: fundo branco, borda suave, imagem contida (object-contain).
    const thumbX = LEFT + CARD_PAD;
    const thumbTop = top + CARD_PAD;
    rect(thumbX, thumbTop, THUMB, THUMB, { fill: C.white, border: C.line, radius: 6 });
    const picture = embedded.get(Number(item.product_id));
    if (picture) {
      const inner = THUMB - 8;
      const scale = Math.min(inner / picture.width, inner / picture.height);
      const w = picture.width * scale;
      const h = picture.height * scale;
      page.drawImage(picture, {
        x: thumbX + (THUMB - w) / 2,
        y: PAGE.height - thumbTop - (THUMB + h) / 2,
        width: w,
        height: h,
      });
    } else {
      rect(thumbX + 4, thumbTop + 4, THUMB - 8, THUMB - 8, { fill: C.soft, radius: 4 });
      text(initials(item.description), thumbX + THUMB / 2, thumbTop + THUMB / 2 - 6, {
        size: 14,
        font: bold,
        color: C.muted,
        align: "center",
      });
    }

    // Nome em destaque e dados discretos abaixo.
    let lineTop = top + CARD_PAD + Math.max(0, (THUMB - textHeight) / 2);
    nameLines.forEach((line) => {
      text(line, TEXT_X, lineTop, { size: 10.5, font: bold });
      lineTop += 13;
    });
    lineTop += 4;
    metaLines.forEach((line) => {
      text(line, TEXT_X, lineTop, { size: 7.8, color: C.muted });
      lineTop += 10;
    });

    // Números à direita, centralizados no bloco.
    const midTop = top + cardHeight / 2 - 9;
    const quantity = Number(item.quantity) || 0;
    const unitCents = Number(item.unit_price_cents) || 0;
    const listCents = Number(item.list_price_cents);
    const hasDiscount = Number.isFinite(listCents) && listCents > unitCents;

    text(String(quantity), COL.qty, midTop, { size: 10.5, font: bold, align: "right" });
    text(item.unit || "un", COL.qty, midTop + 13, { size: 7.5, color: C.muted, align: "right" });

    text(brl(unitCents), COL.unit, midTop, { size: 9.5, align: "right" });
    if (hasDiscount) {
      const listText = brl(listCents);
      const w = text(listText, COL.unit, midTop + 13, { size: 7.5, color: C.muted, align: "right" });
      page.drawLine({
        start: { x: COL.unit - w, y: PAGE.height - (midTop + 13) - 3 },
        end: { x: COL.unit, y: PAGE.height - (midTop + 13) - 3 },
        thickness: 0.6,
        color: C.muted,
      });
    }

    if (hasDiscount) {
      const pct = ((listCents - unitCents) / listCents) * 100;
      text(`-${pctText(pct)}`, COL.discount, midTop, { size: 9.5, font: bold, color: C.ok, align: "right" });
      text(`-${brl((listCents - unitCents) * quantity)}`, COL.discount, midTop + 13, {
        size: 7.5,
        color: C.ok,
        align: "right",
      });
    } else {
      text("-", COL.discount, midTop, { size: 9.5, color: C.muted, align: "right" });
    }

    text(brl(unitCents * quantity), COL.subtotal, midTop + 4, { size: 11, font: bold, align: "right" });

    top += cardHeight + CARD_GAP;
  }

  // ---- Totais + observações (bloco único) ----------------------------------
  const rows = [["Subtotal dos itens", brl(totals.grossCents)]];
  if (totals.discountCents > 0) rows.push(["Descontos", `-${brl(totals.discountCents)}`]);
  if (totals.freteCents > 0) rows.push(["Frete", brl(totals.freteCents)]);
  if (totals.servicosCents > 0) rows.push(["Serviços adicionais", brl(totals.servicosCents)]);
  const totalsW = 222;
  const totalsX = RIGHT - totalsW;
  const totalsHeight = 16 + rows.length * 16 + 10 + 34;

  const notesW = totalsX - LEFT - 20;
  const payment = `Pagamento: ${paymentTermsSummary(order.payment_terms, order.total_cents)}.`;
  const condition = isQuote
    ? `${payment} Proposta válida até ${formatIsoDateBr(validUntil)}. Após essa data, preços e disponibilidade podem mudar.`
    : `${payment} Pedido ${statusLabel(order.status).toLowerCase()} · emitido em ${formatDate(order.created_at)}.`;
  const notesLines = order.observacoes ? wrapWords(regular, safe(order.observacoes), 8.8, notesW - 24, 12) : [];
  const conditionLines = wrapWords(regular, safe(condition), 8, notesW - 24, 4);
  const notesHeight =
    14 + (notesLines.length ? 12 + notesLines.length * 11.5 + 8 : 0) + 12 + conditionLines.length * 10.5 + 10;
  const blockHeight = Math.max(totalsHeight, notesHeight);

  top += 8;
  ensure(blockHeight);

  // Totais
  rect(totalsX, top, totalsW, totalsHeight, { fill: C.soft, radius: 8 });
  let rowTop = top + 14;
  for (const [key, value] of rows) {
    text(key, totalsX + 14, rowTop, { size: 9, color: C.body });
    text(value, RIGHT - 14, rowTop, {
      size: 9,
      color: key === "Descontos" ? C.ok : C.ink,
      align: "right",
    });
    rowTop += 16;
  }
  rowTop += 2;
  hline(rowTop, totalsX + 14, RIGHT - 14, C.line);
  rowTop += 12;
  text("Total geral", totalsX + 14, rowTop + 3, { size: 9.5, font: bold });
  text(brl(order.total_cents), RIGHT - 14, rowTop - 1, { size: 16, font: bold, color: C.accent, align: "right" });

  // Observações e condições
  rect(LEFT, top, notesW, blockHeight, { border: C.line, radius: 8, fill: C.white });
  let noteTop = top + 14;
  if (notesLines.length) {
    label("Observações", LEFT + 12, noteTop);
    noteTop += 12;
    notesLines.forEach((line) => {
      text(line, LEFT + 12, noteTop, { size: 8.8, color: C.body });
      noteTop += 11.5;
    });
    noteTop += 8;
  }
  label("Condições", LEFT + 12, noteTop);
  noteTop += 12;
  conditionLines.forEach((line) => {
    text(line, LEFT + 12, noteTop, { size: 8, color: C.muted });
    noteTop += 10.5;
  });
  top += blockHeight + 18;

  // ---- Pix (opcional, bloco único) -----------------------------------------
  // Só em À vista Pix (ou sem condição, pedidos antigos): em condição parcelada/fiado
  // um QR do total confundiria o cliente; fica só a condição no bloco "Condições".
  let pixShown = false;
  if (shouldShowPixForOrder(company, order.status) && allowsPixQr(order.payment_terms)) {
    try {
      const payload = generatePixPayload({
        key: company.pix_key,
        name: company.pix_name || company.name || "LOJA",
        city: company.pix_city || "BRASIL",
        amountCents: Number(order.total_cents || 0),
        txid: `PED${orderNumber(order.number)}`,
      });
      const matrix = encodeQrMatrix(payload);
      const boxHeight = 124;
      ensure(boxHeight);
      rect(LEFT, top, CONTENT, boxHeight, { border: C.line, radius: 8, fill: C.white });
      drawQrVector(page, matrix, LEFT + 12, top + 12, 100);
      const infoX = LEFT + 126;
      const infoW = RIGHT - infoX - 14;
      label("Pagamento via Pix", infoX, top + 14, { color: C.accent });
      text(brl(order.total_cents), RIGHT - 14, top + 12, { size: 11.5, font: bold, align: "right" });
      text(`Chave Pix: ${String(company.pix_key).trim()}`, infoX, top + 32, { size: 8.5, maxWidth: infoW });
      text(
        `Recebedor: ${normalizePixText(company.pix_name || company.name, 25, "LOJA")} · ${normalizePixText(company.pix_city, 15, "BRASIL")}`,
        infoX,
        top + 45,
        { size: 8, color: C.muted, maxWidth: infoW },
      );
      label("Pix Copia e Cola", infoX, top + 62);
      rect(infoX, top + 73, infoW, 40, { fill: C.soft, radius: 4 });
      const chars = [];
      let rest = payload;
      while (rest.length && chars.length < 4) {
        let take = rest.length;
        while (take > 1 && regular.widthOfTextAtSize(rest.slice(0, take), 6.6) > infoW - 10) take -= 1;
        chars.push(rest.slice(0, take));
        rest = rest.slice(take);
      }
      chars.forEach((line, index) => text(line, infoX + 5, top + 79 + index * 8.5, { size: 6.6, color: C.body }));
      top += boxHeight + 18;
      pixShown = true;
    } catch {
      // Dados do Pix incompletos: o PDF segue sem o bloco.
    }
  }

  // ---- Assinaturas (bloco único) -------------------------------------------
  const signHeight = 66;
  ensure(signHeight);
  const signTop = top + 34;
  const half = (CONTENT - 40) / 2;
  [
    ["Emitente", companyName],
    ["Cliente", order.client_name || ""],
  ].forEach(([role, name], index) => {
    const x = LEFT + index * (half + 40);
    hline(signTop, x, x + half, C.muted, 0.7);
    label(role, x, signTop + 7);
    text(name, x, signTop + 18, { size: 8.5, color: C.body, maxWidth: half });
  });

  // ---- Rodapé em todas as páginas ------------------------------------------
  const pages = doc.getPages();
  pages.forEach((sheet, index) => {
    page = sheet;
    hline(FOOTER_TOP, LEFT, RIGHT, C.line, 0.6);
    text(`${docTitle} nº ${orderNumber(order.number)} · ${companyName}`, LEFT, FOOTER_TOP + 10, {
      size: 7.5,
      color: C.muted,
      maxWidth: 190,
    });
    text("Gerado com Gumô Flow", PAGE.width / 2, FOOTER_TOP + 10, { size: 7.5, color: C.muted, align: "center" });
    text(`Página ${index + 1} de ${pages.length}`, RIGHT, FOOTER_TOP + 10, { size: 7.5, color: C.muted, align: "right" });
  });

  const bytes = await doc.save();
  return { bytes, pageCount: pages.length, pixShown };
}
