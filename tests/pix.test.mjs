import test from "node:test";
import assert from "node:assert/strict";
import {
  crc16ccitt,
  encodeQrMatrix,
  generatePixPayload,
  generatePixQr,
  inferPixKeyType,
  normalizePixKey,
  normalizePixText,
  normalizePixTxid,
  shouldShowPixForOrder,
} from "../lib/pix.js";

function parseEmvTlv(str) {
  const fields = [];
  let i = 0;
  while (i < str.length) {
    const id = str.slice(i, i + 2);
    const len = Number(str.slice(i + 2, i + 4));
    assert.ok(Number.isInteger(len) && len >= 0, `Invalid TLV length at ${i}`);
    const value = str.slice(i + 4, i + 4 + len);
    assert.equal(value.length, len, `Truncated TLV value for field ${id}`);
    fields.push({ id, len, value });
    i += 4 + len;
  }
  return fields;
}

test("crc16ccitt matches standard CCITT-FALSE check value for 123456789", () => {
  assert.equal(crc16ccitt("123456789"), "29B1");
});

test("normalizePixText strips diacritics and enforces BCB max lengths", () => {
  assert.equal(
    normalizePixText("João & Café Distribuidora São Paulo Ltda", 25),
    "Joao & Cafe Distribuidora",
  );
  assert.equal(normalizePixText("São José dos Campos", 15), "Sao Jose dos Ca");
  assert.equal(normalizePixText("   ", 25, "LOJA"), "LOJA");
  assert.equal(normalizePixText("Cuiabá", 15), "Cuiaba");
});

test("normalizePixTxid keeps alphanumeric up to 25 chars or falls back to ***", () => {
  assert.equal(normalizePixTxid("PED-0001"), "PED0001");
  assert.equal(normalizePixTxid(""), "***");
  assert.equal(normalizePixTxid("   ---  "), "***");
  assert.equal(normalizePixTxid("A".repeat(40)).length, 25);
});

test("generatePixPayload produces valid EMVCo BR Code with amount, txid and CRC16", () => {
  const payload = generatePixPayload({
    key: "financeiro@gumoflow.com.br",
    name: "Distribuidora São João Ltda",
    city: "Cuiabá",
    amountCents: 15990,
    txid: "PED0001",
  });

  const fields = parseEmvTlv(payload);
  const byId = Object.fromEntries(fields.map((f) => [f.id, f.value]));

  assert.equal(byId["00"], "01");
  assert.equal(byId["52"], "0000");
  assert.equal(byId["53"], "986");
  assert.equal(byId["54"], "159.90");
  assert.equal(byId["58"], "BR");
  assert.equal(byId["59"], "Distribuidora Sao Joao Lt");
  assert.equal(byId["60"], "Cuiaba");

  const mai = Object.fromEntries(parseEmvTlv(byId["26"]).map((f) => [f.id, f.value]));
  assert.equal(mai["00"], "br.gov.bcb.pix");
  assert.equal(mai["01"], "financeiro@gumoflow.com.br");

  const adf = Object.fromEntries(parseEmvTlv(byId["62"]).map((f) => [f.id, f.value]));
  assert.equal(adf["05"], "PED0001");

  // CRC16 MUST match payload without last 4 chars.
  assert.equal(fields[fields.length - 1].id, "63");
  assert.equal(byId["63"].length, 4);
  assert.equal(crc16ccitt(payload.slice(0, -4)), byId["63"]);
});

test("generatePixPayload omits field 54 when amountCents is 0 or absent", () => {
  const payload = generatePixPayload({
    key: "12345678901",
    name: "Fulano de Tal",
    city: "BRASILIA",
  });
  const fields = parseEmvTlv(payload);
  const byId = Object.fromEntries(fields.map((f) => [f.id, f.value]));
  assert.equal(byId["54"], undefined);
  assert.equal(byId["62"], "0503***");
  assert.equal(crc16ccitt(payload.slice(0, -4)), byId["63"]);
  // Verified against Python stdlib binascii.crc_hqx(..., 0xFFFF) -> 9F79
  assert.equal(
    payload,
    "00020126330014br.gov.bcb.pix0111123456789015204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63049F79",
  );
});

test("shouldShowPixForOrder respects pix_enabled, pix_key, pix_on_quote and status", () => {
  const base = { pix_enabled: 1, pix_key: "12345678901", pix_on_quote: 0 };
  assert.equal(shouldShowPixForOrder(base, "orcamento"), false);
  assert.equal(shouldShowPixForOrder(base, "aprovado"), true);
  assert.equal(shouldShowPixForOrder(base, "separacao"), true);
  assert.equal(shouldShowPixForOrder(base, "enviado"), true);
  assert.equal(shouldShowPixForOrder(base, "entregue"), true);
  assert.equal(shouldShowPixForOrder(base, "cancelado"), false);

  const withQuote = { ...base, pix_on_quote: 1 };
  assert.equal(shouldShowPixForOrder(withQuote, "orcamento"), true);
  assert.equal(shouldShowPixForOrder(withQuote, "cancelado"), false);

  assert.equal(shouldShowPixForOrder({ ...base, pix_enabled: 0 }, "aprovado"), false);
  assert.equal(shouldShowPixForOrder({ ...base, pix_key: "   " }, "aprovado"), false);
});

// Independent ISO/IEC 18004 QR decoder/verifier to guarantee generated QR matrices are scannable.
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
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

const ALIGN = [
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

const BLOCKS_M = [
  null,
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
  [30, 1, 50, 4, 51],
  [22, 6, 36, 2, 37],
  [22, 8, 37, 1, 38],
  [24, 4, 40, 5, 41],
  [24, 5, 41, 5, 42],
];

function decodeQrRoundTrip(matrix) {
  const { size, version, modules } = matrix;
  assert.equal(size, 17 + version * 4);

  // Verify timing patterns & dark module.
  for (let i = 8; i < size - 8; i += 1) {
    assert.equal(modules[6][i], i % 2 === 0);
    assert.equal(modules[i][6], i % 2 === 0);
  }
  assert.equal(modules[size - 8][8], true);

  // Read both copies of 15-bit format info and confirm they match.
  const firstCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let f1 = 0;
  for (const [r, c] of firstCoords) f1 = (f1 << 1) | (modules[r][c] ? 1 : 0);
  let f2 = 0;
  for (let i = 0; i < 7; i += 1) f2 = (f2 << 1) | (modules[size - 1 - i][8] ? 1 : 0);
  for (let i = 7; i < 15; i += 1) f2 = (f2 << 1) | (modules[8][size - 15 + i] ? 1 : 0);
  assert.equal(f1, f2, "Format info copies mismatch");

  const unmaskedFmt = f1 ^ 0x5412;
  // Verify BCH(15,5) remainder is zero.
  let rem = unmaskedFmt;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  assert.equal(rem, 0, "Format info BCH invalid");
  const eccBits = (unmaskedFmt >>> 13) & 0b11;
  const mask = (unmaskedFmt >>> 10) & 0b111;
  assert.equal(eccBits, 0b00, "Expected ECC level M");

  // Verify version info for V >= 7.
  if (version >= 7) {
    let v1 = 0;
    let v2 = 0;
    for (let i = 17; i >= 0; i -= 1) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      v1 = (v1 << 1) | (modules[a][b] ? 1 : 0);
      v2 = (v2 << 1) | (modules[b][a] ? 1 : 0);
    }
    assert.equal(v1, v2, "Version info copies mismatch");
    assert.equal(v1 >>> 12, version, "Version header mismatch");
  }

  // Reconstruct function mask.
  const isFn = Array.from({ length: size }, () => new Uint8Array(size));
  for (let r = 0; r < 9; r += 1) {
    for (let c = 0; c < 9; c += 1) isFn[r][c] = 1;
  }
  for (let r = 0; r < 9; r += 1) {
    for (let c = size - 8; c < size; c += 1) isFn[r][c] = 1;
  }
  for (let r = size - 8; r < size; r += 1) {
    for (let c = 0; c < 9; c += 1) isFn[r][c] = 1;
  }
  for (let i = 0; i < size; i += 1) {
    isFn[6][i] = 1;
    isFn[i][6] = 1;
  }
  const centers = ALIGN[version];
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          isFn[centers[i] + dr][centers[j] + dc] = 1;
        }
      }
    }
  }
  if (version >= 7) {
    for (let r = 0; r < 6; r += 1) {
      for (let c = size - 11; c < size - 8; c += 1) {
        isFn[r][c] = 1;
        isFn[c][r] = 1;
      }
    }
  }

  const maskFn = (r, c) => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  };

  // Read unmasked zigzag bits.
  const bits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (isFn[r][c]) continue;
        const raw = modules[r][c] ? 1 : 0;
        bits.push(maskFn(r, c) ? raw ^ 1 : raw);
      }
    }
    upward = !upward;
  }

  const [ecPerBlock, g1b, g1d, g2b, g2d] = BLOCKS_M[version];
  const expectedTotalCodewords = g1b * (g1d + ecPerBlock) + g2b * (g2d + ecPerBlock);
  assert.equal(Math.floor(bits.length / 8), expectedTotalCodewords, `Capacity mismatch on V${version}`);

  const codewords = new Uint8Array(expectedTotalCodewords);
  for (let i = 0; i < expectedTotalCodewords; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) val = (val << 1) | bits[i * 8 + b];
    codewords[i] = val;
  }

  // De-interleave blocks and verify Reed-Solomon syndromes == 0.
  const totalBlocks = g1b + g2b;
  const dataBlocks = Array.from({ length: totalBlocks }, (_, idx) =>
    new Uint8Array(idx < g1b ? g1d : g2d),
  );
  const ecBlocks = Array.from({ length: totalBlocks }, () => new Uint8Array(ecPerBlock));

  let pos = 0;
  const maxD = Math.max(g1d, g2d);
  for (let i = 0; i < maxD; i += 1) {
    for (let b = 0; b < totalBlocks; b += 1) {
      if (i < dataBlocks[b].length) dataBlocks[b][i] = codewords[pos++];
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < totalBlocks; b += 1) {
      ecBlocks[b][i] = codewords[pos++];
    }
  }

  for (let b = 0; b < totalBlocks; b += 1) {
    const full = new Uint8Array(dataBlocks[b].length + ecPerBlock);
    full.set(dataBlocks[b], 0);
    full.set(ecBlocks[b], dataBlocks[b].length);
    for (let s = 0; s < ecPerBlock; s += 1) {
      const alpha = GF_EXP[s];
      let evalVal = 0;
      for (let k = 0; k < full.length; k += 1) {
        evalVal = gfMul(evalVal, alpha) ^ full[k];
      }
      assert.equal(evalVal, 0, `Non-zero RS syndrome in block ${b}, s=${s}`);
    }
  }

  // Reassemble data bitstream and decode Byte mode payload.
  const dataBits = [];
  for (const blk of dataBlocks) {
    for (const byte of blk) {
      for (let i = 7; i >= 0; i -= 1) dataBits.push((byte >>> i) & 1);
    }
  }
  let bi = 0;
  const readBits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i += 1) v = (v << 1) | dataBits[bi++];
    return v;
  };
  assert.equal(readBits(4), 0b0100, "Expected Byte mode");
  const len = readBits(version <= 9 ? 8 : 16);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) out[i] = readBits(8);
  return new TextDecoder().decode(out);
}

test("QR Code matrix round-trip decodes Pix payloads across short, standard, and V10+ lengths", () => {
  const samples = [
    generatePixPayload({
      key: "12345678901",
      name: "Loja Teste",
      city: "Cuiaba",
      amountCents: 2500,
      txid: "PED0001",
    }),
    generatePixPayload({
      key: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
      name: "Distribuidora São José dos Campos",
      city: "São José",
      amountCents: 198750,
      txid: "PED0123",
      description: "Pedido 0123 Gumo Flow",
    }),
    // Long string forcing Version 10+ (16-bit byte length indicator)
    `000201${"A".repeat(190)}`,
  ];

  for (const sample of samples) {
    const matrix = encodeQrMatrix(sample);
    const decoded = decodeQrRoundTrip(matrix);
    assert.equal(decoded, sample);
  }
});

test("generatePixQr returns payload, matrix and valid SVG", () => {
  const { payload, matrix, svg } = generatePixQr({
    key: "pix@empresa.com.br",
    name: "Empresa Exemplo",
    city: "Sao Paulo",
    amountCents: 4990,
    txid: "PED0015",
  });
  assert.equal(decodeQrRoundTrip(matrix), payload);
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("<path d="));
  assert.ok(svg.endsWith("</svg>"));
});

test("normalizePixKey formats keys according to BCB DICT rules per key type", () => {
  // Celular: remove máscara/espaços e garante prefixo +55
  assert.equal(normalizePixKey("(65) 99910-4264", "celular"), "+5565999104264");
  assert.equal(normalizePixKey("+55 (65) 99910-4264", "celular"), "+5565999104264");
  assert.equal(normalizePixKey("065 99910-4264", "celular"), "+5565999104264");
  assert.equal(normalizePixKey("(55) 99910-4264", "celular"), "+5555999104264");
  assert.equal(normalizePixKey("5565999104264", "celular"), "+5565999104264");

  // CPF e CNPJ: apenas dígitos puros (11 ou 14)
  assert.equal(normalizePixKey("123.456.789-01", "cpf"), "12345678901");
  assert.equal(normalizePixKey("12.345.678/0001-99", "cnpj"), "12345678000199");

  // E-mail: trim e minúsculas
  assert.equal(normalizePixKey("  Financeiro@Empresa.COM.BR  ", "email"), "financeiro@empresa.com.br");

  // Chave aleatória: trim preservando o UUID
  assert.equal(
    normalizePixKey("  f47ac10b-58cc-4372-a567-0e02b2c3d479  ", "aleatoria"),
    "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  );
});

test("inferPixKeyType detects saved key types accurately", () => {
  assert.equal(inferPixKeyType("+5565999104264"), "celular");
  assert.equal(inferPixKeyType("(65) 99910-4264"), "celular");
  assert.equal(inferPixKeyType("12345678901"), "cpf");
  assert.equal(inferPixKeyType("123.456.789-01"), "cpf");
  assert.equal(inferPixKeyType("12345678000199"), "cnpj");
  assert.equal(inferPixKeyType("12.345.678/0001-99"), "cnpj");
  assert.equal(inferPixKeyType("pix@empresa.com.br"), "email");
  assert.equal(inferPixKeyType("f47ac10b-58cc-4372-a567-0e02b2c3d479"), "aleatoria");
  assert.equal(inferPixKeyType(""), "celular");
});

test("generatePixPayload normalizes cellular key with +55 when keyType is celular", () => {
  const payload = generatePixPayload({
    key: "(65) 99910-4264",
    keyType: "celular",
    name: "Gumo Flow",
    city: "Cuiaba",
    amountCents: 10000,
    txid: "PED0010",
  });
  const fields = Object.fromEntries(parseEmvTlv(payload).map((f) => [f.id, f.value]));
  const mai = Object.fromEntries(parseEmvTlv(fields["26"]).map((f) => [f.id, f.value]));
  assert.equal(mai["01"], "+5565999104264");
  assert.equal(crc16ccitt(payload.slice(0, -4)), fields["63"]);
});
