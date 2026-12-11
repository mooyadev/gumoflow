// Código de recuperação: 12 letras e números, em 3 grupos.
// O alfabeto evita letras e números parecidos (I, O, 0, 1).
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GROUPS = 3;
const SIZE = 4;

export function newRecoveryCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(GROUPS * SIZE));
  const groups = [];
  for (let group = 0; group < GROUPS; group += 1) {
    let text = "";
    for (let i = 0; i < SIZE; i += 1) {
      text += ALPHABET[bytes[group * SIZE + i] % ALPHABET.length];
    }
    groups.push(text);
  }
  return groups.join("-");
}

// Aceita com ou sem hífen, em maiúsculas ou minúsculas.
export function normalizeRecoveryCode(value) {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}
