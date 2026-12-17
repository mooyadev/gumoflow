// Gerador de QR Code ISO/IEC 18004 em JavaScript puro (zero dependências nativas).
// Compatível com Cloudflare Workers, Node.js e navegador.
// Suporta modo Byte (UTF-8), correção de erro nível M, versões 1 a 15 (até 412 bytes).

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j += 1) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return rem;
}

// ISO/IEC 18004 Table 9 — ECC Level M, Versions 1..15.
// [version, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
const VERSION_M = [
  null,
  [1, 10, 1, 16, 0, 0],
  [2, 16, 1, 28, 0, 0],
  [3, 26, 1, 44, 0, 0],
  [4, 18, 2, 32, 0, 0],
  [5, 24, 2, 43, 0, 0],
  [6, 16, 4, 27, 0, 0],
  [7, 18, 4, 31, 0, 0],
  [8, 22, 2, 38, 2, 39],
  [9, 22, 3, 36, 2, 37],
  [10, 26, 4, 43, 1, 44],
  [11, 30, 1, 50, 4, 51],
  [12, 22, 6, 36, 2, 37],
  [13, 22, 8, 37, 1, 38],
  [14, 24, 4, 40, 5, 41],
  [15, 24, 5, 41, 5, 42],
];

// ISO/IEC 18004 Annex E Table E.1 — Alignment pattern center coordinates.
const ALIGNMENT_CENTERS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
];

function dataCapacityBytes(version) {
  const [, , g1b, g1d, g2b, g2d] = VERSION_M[version];
  return g1b * g1d + g2b * g2d;
}

function chooseVersion(byteLength) {
  for (let v = 1; v < VERSION_M.length; v += 1) {
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    const neededBytes = Math.ceil((headerBits + byteLength * 8) / 8);
    if (neededBytes <= dataCapacityBytes(v)) return v;
  }
  throw new Error("Conteúdo excede a capacidade suportada para o QR Code.");
}

function encodeDataCodewords(bytes, version) {
  const capacityBytes = dataCapacityBytes(version);
  const capacityBits = capacityBytes * 8;
  const bits = [];

  const pushBits = (value, length) => {
    for (let i = length - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1);
    }
  };

  // Modo Byte (0100) + contagem de caracteres + payload UTF-8.
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }

  // Terminador (até 4 zeros) e alinhamento em byte.
  const term = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(capacityBytes);
  let byteIndex = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j += 1) val = (val << 1) | bits[i + j];
    codewords[byteIndex] = val;
    byteIndex += 1;
  }

  // Bytes de preenchimento alternados (0xEC, 0x11).
  let padToggle = 0;
  while (byteIndex < capacityBytes) {
    codewords[byteIndex] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
    byteIndex += 1;
  }

  return codewords;
}

function buildFinalCodewords(dataCodewords, version) {
  const [, ecPerBlock, g1b, g1d, g2b, g2d] = VERSION_M[version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < g1b; i += 1) {
    const slice = dataCodewords.subarray(offset, offset + g1d);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
    offset += g1d;
  }
  for (let i = 0; i < g2b; i += 1) {
    const slice = dataCodewords.subarray(offset, offset + g2d);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
    offset += g2d;
  }

  const maxDataLen = Math.max(g1d, g2d);
  const result = [];
  for (let i = 0; i < maxDataLen; i += 1) {
    for (let b = 0; b < dataBlocks.length; b += 1) {
      if (i < dataBlocks[b].length) result.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      result.push(ecBlocks[b][i]);
    }
  }

  return new Uint8Array(result);
}

function bchFormatBits(eccBits, mask) {
  const data = (eccBits << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function createEmptyGrid(size) {
  return Array.from({ length: size }, () => new Uint8Array(size));
}

function placeFunctionPatterns(version) {
  const size = 17 + version * 4;
  const modules = createEmptyGrid(size);
  const isFunction = createEmptyGrid(size);

  const setFn = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunction[r][c] = 1;
  };

  // Finder patterns (7x7) + separador branco de 1 módulo.
  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns (linha 6 e coluna 6).
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    setFn(6, i, dark);
    setFn(i, 6, dark);
  }

  // Alignment patterns.
  const centers = ALIGNMENT_CENTERS[version];
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const cr = centers[i];
      const cc = centers[j];
      const inTopLeft = i === 0 && j === 0;
      const inTopRight = i === 0 && j === centers.length - 1;
      const inBottomLeft = i === centers.length - 1 && j === 0;
      if (inTopLeft || inTopRight || inBottomLeft) continue;

      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(cr + dr, cc + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Reserva áreas de formato (preenchidas após escolher a máscara).
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFn(8, i, false);
    setFn(i, 8, false);
  }
  // Dark module fixo em (4 * version + 9, 8).
  setFn(size - 8, 8, true);

  // Version info (versão >= 7).
  if (version >= 7) {
    const vBits = bchVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = Boolean((vBits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  return { size, modules, isFunction };
}

function drawFormatInfo(modules, size, mask) {
  // ECC Level M = 0b00.
  const bits = bchFormatBits(0b00, mask);

  // Cópia 1 (ao redor do finder superior esquerdo).
  const firstCoords = [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ];
  for (let i = 0; i < 15; i += 1) {
    const dark = (bits >>> (14 - i)) & 1;
    const [r, c] = firstCoords[i];
    modules[r][c] = dark;
  }

  // Cópia 2 (inferior esquerda + superior direita).
  for (let i = 0; i < 7; i += 1) {
    modules[size - 1 - i][8] = (bits >>> (14 - i)) & 1;
  }
  for (let i = 7; i < 15; i += 1) {
    modules[8][size - 15 + i] = (bits >>> (14 - i)) & 1;
  }
  modules[size - 8][8] = 1;
}

function placeDataBits(modules, isFunction, size, codewords) {
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (isFunction[r][c]) continue;
        let dark = 0;
        if (bitIndex < totalBits) {
          dark = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        modules[r][c] = dark;
      }
    }
    upward = !upward;
  }
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(baseModules, isFunction, size, mask) {
  const masked = createEmptyGrid(size);
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const bit = baseModules[r][c];
      masked[r][c] = !isFunction[r][c] && maskCondition(mask, r, c) ? bit ^ 1 : bit;
    }
  }
  drawFormatInfo(masked, size, mask);
  return masked;
}

function finderLikeCount(line) {
  let count = 0;
  for (let i = 0; i <= line.length - 11; i += 1) {
    const a =
      line[i] === 1 &&
      line[i + 1] === 0 &&
      line[i + 2] === 1 &&
      line[i + 3] === 1 &&
      line[i + 4] === 1 &&
      line[i + 5] === 0 &&
      line[i + 6] === 1 &&
      line[i + 7] === 0 &&
      line[i + 8] === 0 &&
      line[i + 9] === 0 &&
      line[i + 10] === 0;
    const b =
      line[i] === 0 &&
      line[i + 1] === 0 &&
      line[i + 2] === 0 &&
      line[i + 3] === 0 &&
      line[i + 4] === 1 &&
      line[i + 5] === 0 &&
      line[i + 6] === 1 &&
      line[i + 7] === 1 &&
      line[i + 8] === 1 &&
      line[i + 9] === 0 &&
      line[i + 10] === 1;
    if (a || b) count += 1;
  }
  return count;
}

function penaltyScore(modules, size) {
  let score = 0;

  // Regra 1: sequências adjacentes >= 5 da mesma cor (linhas e colunas).
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Regra 2: blocos 2x2 da mesma cor.
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // Regra 3: padrões parecidos com finder (1:1:3:1:1 com 4 brancos).
  const colBuf = new Uint8Array(size);
  for (let r = 0; r < size; r += 1) {
    score += finderLikeCount(modules[r]) * 40;
  }
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r < size; r += 1) colBuf[r] = modules[r][c];
    score += finderLikeCount(colBuf) * 40;
  }

  // Regra 4: proporção de módulos escuros perto de 50%.
  let dark = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) dark += modules[r][c];
  }
  const total = size * size;
  const k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
  score += k * 10;

  return score;
}

/**
 * Gera a matriz booleana de módulos de um QR Code (ECC nível M, modo Byte).
 * @param {string} text
 * @returns {{ size: number, version: number, mask: number, modules: boolean[][] }}
 */
export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  const version = chooseVersion(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, version);
  const finalCodewords = buildFinalCodewords(dataCodewords, version);

  const { size, modules: base, isFunction } = placeFunctionPatterns(version);
  placeDataBits(base, isFunction, size, finalCodewords);

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = null;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(base, isFunction, size, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  const modules = bestGrid.map((row) => Array.from(row, (cell) => cell === 1));
  return { size, version, mask: bestMask, modules };
}

/**
 * Extrai os dados vetoriais do QR Code (viewSize + path único) para renderização
 * declarativa segura em JSX (sem injeção de HTML bruto).
 */
export function qrMatrixToSvgParts(matrix, options = {}) {
  const {
    quietZone = 4,
    darkColor = "#09090F",
    lightColor = "#FFFFFF",
    ariaLabel = "QR Code Pix",
  } = options;

  const { size, modules } = matrix;
  const viewSize = size + quietZone * 2;
  const commands = [];

  for (let r = 0; r < size; r += 1) {
    const row = modules[r];
    let c = 0;
    while (c < size) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < size && row[c]) c += 1;
      const run = c - start;
      commands.push(`M${start + quietZone},${r + quietZone}h${run}v1h-${run}z`);
    }
  }

  return {
    viewSize,
    pathData: commands.join(""),
    darkColor,
    lightColor,
    ariaLabel,
  };
}

/**
 * Gera um SVG vetorial compacto (caminho único) pronto para exibir na web.
 */
export function qrMatrixToSvg(matrix, options = {}) {
  const { viewSize, pathData, darkColor, lightColor, ariaLabel } = qrMatrixToSvgParts(
    matrix,
    options,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges" role="img" aria-label="${ariaLabel}"><rect width="${viewSize}" height="${viewSize}" fill="${lightColor}"/><path d="${pathData}" fill="${darkColor}"/></svg>`;
}

export function generateQrSvg(text, options = {}) {
  return qrMatrixToSvg(encodeQrMatrix(text), options);
}
