// Criptografia nativa via Web Crypto API para Cloudflare Workers (zero node:crypto).
// A Cloudflare Workers limita PBKDF2 a no máximo 100.000 iterações.
export const PBKDF2_ITERATIONS = 100000;
export const PBKDF2_HASH = "SHA-256";
export const PBKDF2_KEY_BITS = 256;
export const PBKDF2_SALT_BYTES = 16;
export const PBKDF2_SCHEME = "pbkdf2_sha256";

const encoder = new TextEncoder();

export function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(value) {
  if (typeof value !== "string" || value.length === 0 || value.length % 2 !== 0) {
    return null;
  }
  if (!/^[0-9a-fA-F]+$/.test(value)) {
    return null;
  }
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Comparação de Uint8Array em tempo constante.
 */
export function constantTimeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Comparação de strings em tempo constante.
 */
export function constantTimeEqualStrings(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const valA = i < bytesA.length ? bytesA[i] : 0;
    const valB = i < bytesB.length ? bytesB[i] : 0;
    diff |= valA ^ valB;
  }
  return diff === 0;
}

/**
 * Valida força mínima da senha: mínimo 8 caracteres, contendo ao menos 1 letra e 1 número.
 */
export function validatePasswordStrength(password) {
  if (typeof password !== "string") {
    return {
      valid: false,
      error: "Informe uma senha válida.",
    };
  }

  if (password.length < 8) {
    return {
      valid: false,
      error: "A senha deve ter no mínimo 8 caracteres, contendo pelo menos 1 letra e 1 número.",
    };
  }

  if (password.length > 256) {
    return {
      valid: false,
      error: "A senha deve ter no máximo 256 caracteres.",
    };
  }

  const hasLetter = /\p{L}/u.test(password);
  const hasNumber = /\d/.test(password);

  if (!hasLetter || !hasNumber) {
    return {
      valid: false,
      error: "A senha deve conter pelo menos 1 letra e 1 número.",
    };
  }

  return { valid: true };
}

async function derivePbkdf2(password, saltBytes, iterations) {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: PBKDF2_HASH,
    },
    key,
    PBKDF2_KEY_BITS,
  );
  return new Uint8Array(bits);
}

/**
 * Gera hash PBKDF2-SHA256 no formato oficial:
 * pbkdf2_sha256$100000$<salt_hex>$<hash_hex>
 */
export async function hashPassword(password) {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Senha obrigatória para geração de hash.");
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const hash = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_SCHEME}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(hash)}`;
}

function parseStoredHash(stored) {
  if (typeof stored !== "string" || !stored.trim()) return null;

  // Formato oficial v2: pbkdf2_sha256$100000$<salt_hex>$<hash_hex>
  if (stored.startsWith(`${PBKDF2_SCHEME}$`)) {
    const parts = stored.split("$");
    if (parts.length !== 4) return null;
    const [, iterationsRaw, saltHex, hashHex] = parts;
    const iterations = Number.parseInt(iterationsRaw, 10);
    if (!Number.isFinite(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS) {
      return null;
    }
    const salt = hexToBytes(saltHex);
    const expected = hexToBytes(hashHex);
    if (!salt || !expected || salt.length < 8 || expected.length !== 32) return null;
    return { iterations, salt, expected };
  }

  // Compatibilidade retroativa com contas e códigos legados do Gumô Flow (pbkdf2:100000:<salt>:<hash>)
  if (stored.startsWith("pbkdf2:")) {
    const parts = stored.split(":");
    if (parts.length !== 4) return null;
    const [, iterationsRaw, saltHex, hashHex] = parts;
    const iterations = Number.parseInt(iterationsRaw, 10);
    if (!Number.isFinite(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS) {
      return null;
    }
    const salt = hexToBytes(saltHex);
    const expected = hexToBytes(hashHex);
    if (!salt || !expected || salt.length < 8 || expected.length !== 32) return null;
    return { iterations, salt, expected };
  }

  return null;
}

/**
 * Verifica senha contra hash salvo no D1 em tempo constante.
 */
export async function verifyPassword(password, stored) {
  if (typeof password !== "string" || password.length === 0) return false;
  const parsed = parseStoredHash(stored);
  if (!parsed) return false;

  const actual = await derivePbkdf2(password, parsed.salt, parsed.iterations);
  return constantTimeEqualBytes(parsed.expected, actual);
}

/**
 * Gera token aleatório criptograficamente seguro (32 bytes = 64 caracteres hex por padrão).
 */
export function generateSecureToken(byteLength = 32) {
  const size = Number.isInteger(byteLength) && byteLength >= 16 ? byteLength : 32;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(size));
  return bytesToHex(bytes);
}

/**
 * Calcula SHA-256 em hexadecimal minúsculo via Web Crypto API (para armazenar apenas o hash do token).
 */
export async function sha256Hex(value) {
  const input = typeof value === "string" ? value : String(value ?? "");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}
