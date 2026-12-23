// Perfis e permissões por módulo da equipe (ADR-028). Regras puras, sem banco: o
// mesmo código decide no servidor (403, telas, Gumô IA) e desenha a tela Equipe.
// O padrão é sempre negar: papel ou módulo desconhecido não libera nada.

/** Módulos que o dono liga ou desliga por pessoa. */
export const PERMISSION_MODULES = Object.freeze([
  {
    id: "financeiro",
    label: "Financeiro e baixas",
    description: "Contas a receber, marcar e desfazer pagamento, comissão.",
  },
  {
    id: "relatorios",
    label: "Relatórios e faturamento",
    description: "Total vendido, ticket médio, ranking e exportação.",
  },
  {
    id: "catalogo",
    label: "Editar catálogo, preços e estoque",
    description: "Produtos, custo, descontos, preços especiais e catálogo online.",
  },
  {
    id: "equipe",
    label: "Gerenciar equipe",
    description: "Convidar, editar e desativar, até o limite do próprio acesso.",
  },
]);

/** Só do dono, não aparece como opção: empresa, Pix, avisos, tema e backup. */
const OWNER_ONLY = "configuracoes";

export const PROFILES = Object.freeze([
  { id: "dono", label: "Dono / Sócio", description: "Acesso total à loja, inclusive equipe e configurações." },
  { id: "vendedor", label: "Vendedor", description: "Orçamentos, pedidos, clientes e consulta ao catálogo." },
  { id: "personalizado", label: "Personalizado", description: "Vendedor mais os módulos que você ligar." },
]);

const MODULE_IDS = PERMISSION_MODULES.map((item) => item.id);

export function profileLabel(role) {
  return PROFILES.find((profile) => profile.id === role)?.label ?? "Vendedor";
}

function knownModules(list) {
  return Array.isArray(list) ? MODULE_IDS.filter((id) => list.includes(id)) : [];
}

function parseList(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

/** Linha do banco (ou lista já lida) → acesso efetivo { role, permissions }. */
export function resolveAccess({ role, permissions } = {}) {
  if (role === "dono") return { role: "dono", permissions: [...MODULE_IDS] };
  if (role === "personalizado") return { role, permissions: knownModules(parseList(permissions)) };
  return { role: "vendedor", permissions: [] };
}

export function can(access, moduleId) {
  if (!access) return false;
  if (access.role === "dono") return moduleId === OWNER_ONLY || MODULE_IDS.includes(moduleId);
  return Array.isArray(access.permissions) && MODULE_IDS.includes(moduleId) && access.permissions.includes(moduleId);
}

/** Totais de venda da empresa: tela de pedidos e contexto da Gumô IA. */
export function canSeeRevenue(access) {
  return can(access, "relatorios") || can(access, "financeiro");
}

/** Módulos para o menu: { financeiro: bool, …, configuracoes: bool }. */
export function visibleModules(access) {
  return Object.fromEntries([...MODULE_IDS, OWNER_ONLY].map((id) => [id, can(access, id)]));
}

/** Valida o que veio da tela. → { role, permissions } | null (inválido) */
export function parseProfile({ role, permissions = [] } = {}) {
  if (role === "dono" || role === "vendedor") return { role, permissions: [] };
  if (role !== "personalizado" || !Array.isArray(permissions)) return null;
  if (!permissions.every((id) => MODULE_IDS.includes(id))) return null;
  const list = knownModules(permissions);
  return list.length > 0 ? { role, permissions: list } : { role: "vendedor", permissions: [] };
}

/** Só dono cria dono; os demais concedem no máximo os módulos que têm. */
export function canGrant(actorAccess, profile) {
  if (actorAccess?.role === "dono") return true;
  return profile.role !== "dono" && profile.permissions.every((id) => can(actorAccess, id));
}

/** Guarda de Route Handler: 403 sem dados para quem não tem o módulo, senão null. */
export function denyUnless(access, moduleId) {
  if (can(access, moduleId)) return null;
  return new Response("Seu usuário não tem acesso a este módulo. Peça ao dono da empresa para liberar em Equipe.", {
    status: 403,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}
