/**
 * Parser seguro de Markdown para AST (sem HTML cru e sem dependências externas).
 * Suporta títulos (#..####), negrito (**), itálico (* / _), negrito+itálico (***),
 * código inline (`...`), blocos de código (```), citações (>), listas (- / * / 1.)
 * e links seguros (http/https/mailto).
 */

function isSafeLinkHref(rawHref) {
  const href = String(rawHref || "").trim();
  if (!href) return false;
  if (/^mailto:[^\s]+$/i.test(href)) return true;
  try {
    const parsed = new URL(href);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Converte uma linha de texto em tokens inline seguros para renderização React.
 */
export function parseInlineMarkdown(rawText) {
  const text = String(rawText ?? "");
  if (!text) return [];

  const tokens = [];
  const pattern =
    /(`[^`\n]+`)|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*\*([^*\n]+?)\*\*\*)|(_{3}([^_\n]+?)_{3})|(\*\*([^*\n]+?)\*\*)|(__([^_\n]+?)__)|(\*([^*\n]+?)\*)|((?:^|(?<=[\s(\[{"']))_([^_\n]+?)_(?=$|[\s.,;:!?)\]}'"]))/g;

  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }

    if (match[1]) {
      // `codigo inline`
      tokens.push({ type: "code", text: match[1].slice(1, -1) });
    } else if (match[2]) {
      // [label](href)
      const label = match[3];
      const href = match[4];
      if (isSafeLinkHref(href)) {
        tokens.push({ type: "link", label, href });
      } else {
        tokens.push({ type: "text", text: label });
      }
    } else if (match[5] || match[7]) {
      // ***bold italic*** ou ___bold italic___
      const inner = match[6] ?? match[8] ?? "";
      tokens.push({ type: "bold_italic", children: parseInlineMarkdown(inner) });
    } else if (match[9] || match[11]) {
      // **bold** ou __bold__
      const inner = match[10] ?? match[12] ?? "";
      tokens.push({ type: "bold", children: parseInlineMarkdown(inner) });
    } else if (match[13] || match[15]) {
      // *italic* ou _italic_
      const inner = match[14] ?? match[16] ?? "";
      tokens.push({ type: "italic", children: parseInlineMarkdown(inner) });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", text: text.slice(lastIndex) });
  }

  return tokens;
}

/**
 * Converte texto Markdown em blocos estruturados para renderização segura em React.
 */
export function parseMarkdownBlocks(rawMarkdown) {
  const normalized = String(rawMarkdown ?? "").replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return [];

  const lines = normalized.split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Bloco de código cercado por ```
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith("```")) {
        i += 1;
      }
      blocks.push({
        type: "code_block",
        lang,
        code: codeLines.join("\n"),
      });
      continue;
    }

    // Título (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1].length));
      blocks.push({
        type: "heading",
        level,
        tokens: parseInlineMarkdown(headingMatch[2]),
      });
      i += 1;
      continue;
    }

    // Regra horizontal
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Citação (> ...)
    if (/^>\s?/.test(trimmed)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({
        type: "blockquote",
        lines: quoteLines.map((q) => parseInlineMarkdown(q)),
      });
      continue;
    }

    // Lista não ordenada (-, *, +, •)
    if (/^\s*[-*+•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+•]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*+•]\s+/, "").trim();
        items.push(parseInlineMarkdown(content));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Lista ordenada (1. ou 1))
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*\d+[.)]\s+/, "").trim();
        items.push(parseInlineMarkdown(content));
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Parágrafo (agrupa linhas consecutivas até próximo bloco ou linha em branco)
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith("```") ||
        /^#{1,6}\s+/.test(curTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^>\s?/.test(curTrim) ||
        /^\s*[-*+•]\s+/.test(cur) ||
        /^\s*\d+[.)]\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(parseInlineMarkdown(curTrim));
      i += 1;
    }

    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paraLines });
    }
  }

  return blocks;
}

/**
 * Extrai texto puro de um AST de tokens (útil para testes e acessibilidade).
 */
export function flattenInlineTokens(tokens = []) {
  return tokens
    .map((tok) => {
      if (!tok) return "";
      if (tok.type === "text" || tok.type === "code") return tok.text;
      if (tok.type === "link") return tok.label;
      if (Array.isArray(tok.children)) return flattenInlineTokens(tok.children);
      return "";
    })
    .join("");
}
