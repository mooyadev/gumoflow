// Núcleo de POST /api/loja/[slug]/pedido, com banco e requisição injetados (testável em Node).

import { getClientIp } from "./auth-session-core.js";
import { claimCatalogIpAttempt, claimCatalogStoreSlot } from "./catalog-rate-limit.js";
import { createCatalogoDraft, loadCompanyBySlug, normalizeSlug } from "./catalogo-online.js";

const fail = (status, error) => ({ status, body: { ok: false, error } });

function tooMany(message, { retryAfterMinutes }) {
  return { ...fail(429, `${message} Tente novamente em ${retryAfterMinutes} minuto(s).`), retryAfterSec: retryAfterMinutes * 60 };
}

/** → { status, body, retryAfterSec? } pronto para virar resposta HTTP. */
export async function handleCatalogOrder(db, { slug: rawSlug, request, secret = "", nowMs = Date.now() }) {
  const slug = normalizeSlug(rawSlug);
  const company = slug ? await loadCompanyBySlug(db, slug) : null;
  if (!company) return fail(404, "Loja não encontrada ou inativa.");

  const byIp = await claimCatalogIpAttempt(db, { slug, ip: getClientIp(request), secret, nowMs });
  if (!byIp.allowed) return tooMany("Muitas tentativas.", byIp);

  let body;
  try {
    body = await request.json();
  } catch {
    return fail(400, "Requisição inválida.");
  }

  // O teto da loja só conta quem passou pelo limite do próprio IP.
  const byStore = await claimCatalogStoreSlot(db, { slug, nowMs });
  if (!byStore.allowed) return tooMany("A loja recebeu muitos pedidos agora.", byStore);

  const result = await createCatalogoDraft(db, company.id, {
    nome: body?.nome,
    whatsapp: body?.whatsapp,
    empresaCnpj: body?.empresaCnpj,
    observacoes: body?.observacoes,
    items: body?.items,
  });
  if (!result.ok) return fail(400, result.error);
  return { status: 200, body: { ok: true, orderNumber: result.orderNumber, companyWhatsapp: company.whatsapp } };
}
