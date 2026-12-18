// Seções de /conta: "empresa" (configurações compartilhadas com a equipe) e
// "perfil" (dados pessoais e senha deste login). /conta sem parâmetro continua
// funcionando: o dono cai em Empresa; o vendedor, em Meu perfil e senha.
export const ACCOUNT_SECTIONS = ["empresa", "perfil"];
export const ACCOUNT_COMPANY_HREF = "/conta?secao=empresa";
export const ACCOUNT_PROFILE_HREF = "/conta?secao=perfil";

export function resolveAccountSection(value, canManage) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (ACCOUNT_SECTIONS.includes(raw)) return raw;
  return canManage ? "empresa" : "perfil";
}

// Empresa recém-criada sem nome: mostra "Minha empresa" em vez de "Sem nome".
export function companyLabel(name) {
  return String(name ?? "").trim() || "Minha empresa";
}
