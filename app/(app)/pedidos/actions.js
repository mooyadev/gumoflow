"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, get, getDB, run } from "@/lib/db";
import { insertOrderWithNumber } from "@/lib/order-number";
import { parseInactiveParams } from "@/lib/inactive-clients";
import { defaultValidUntil } from "@/lib/order-commercial";
import { repeatLastOrderCore, repeatOrderCore } from "@/lib/order-repeat";
import {
  changeOrderStatusCore,
  convertQuoteToOrderCore,
  createOrderCore,
  updateOrderCore,
} from "@/lib/order-workflow";
import { loadClientPricing } from "@/lib/pricing";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import { regenerateShareToken, revokeShareToken } from "@/lib/share-link";

// Comissão exige o módulo Financeiro: para os demais, o campo enviado é ignorado
// (na criação fica 0; na edição, mantém a comissão gravada).
function extrasFor(input, access) {
  const extras = input?.extras ? { ...input.extras } : undefined;
  if (extras && !can(access, "financeiro")) delete extras.comissaoPct;
  return extras;
}

export async function createOrder(input) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const db = await getDB();

  // Só quem pode mexer em preço edita o preço de uma linha; o servidor decide.
  const access = await getCompanyAccess(user, company.id);
  const canOverridePrice = can(access, "catalogo");

  const result = await createOrderCore(db, {
    companyId: company.id,
    userId: user.id,
    clientId: input?.clientId,
    items: input?.items,
    canOverridePrice,
    extras: extrasFor(input, access),
  });
  if (result.ok) revalidatePath("/pedidos");
  return result;
}

// Edita um pedido que ainda não saiu para separação.
// Os preços vêm do banco; o total é recalculado no servidor.
export async function updateOrder(orderId, input) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const db = await getDB();

  const access = await getCompanyAccess(user, company.id);
  const canOverridePrice = can(access, "catalogo");

  const result = await updateOrderCore(db, {
    companyId: company.id,
    orderId,
    clientId: input?.clientId,
    items: input?.items,
    canOverridePrice,
    extras: extrasFor(input, access),
  });
  if (result.ok) {
    revalidatePath("/pedidos");
    revalidatePath(`/pedidos/${result.id}`);
  }
  if (result.ok) revalidatePath("/financeiro");
  return { ok: result.ok, id: result.id, error: result.error };
}

// Tabela de preço do cliente para a prévia na tela (o servidor recalcula ao salvar).
export async function getClientPricing(clientId) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const db = await getDB();
  const pricing = await loadClientPricing(db, company.id, clientId);
  return pricing ?? { clientId: 0, defaultDiscountPct: 0, rules: {} };
}

// Copia um pedido para um orçamento novo, com outro número e os mesmos itens.
// Serve para vender de novo e para refazer um pedido que já saiu do estoque.
export async function duplicateOrder(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const id = Number(formData.get("id"));
  const order = await get("SELECT * FROM orders WHERE id = ? AND company_id = ?", [id, company.id]);
  if (!order) redirect("/pedidos");

  const items = await all(
    `SELECT product_id, description, unit, quantity, unit_price_cents, price_source, list_price_cents, discount_pct
       FROM order_items
      WHERE order_id = ?
      ORDER BY id`,
    [id],
  );
  if (items.length === 0) redirect(`/pedidos/${id}`);

  const db = await getDB();

  // Número sequencial com retry automático em conflito UNIQUE (criações simultâneas).
  const number = await insertOrderWithNumber(db, company.id, (number) => [
    db
      .prepare(
        `INSERT INTO orders (company_id, number, client_id, status, total_cents, created_by, valid_until, frete_cents, servicos_cents, observacoes, payment_terms, vendedor_nome, comissao_pct)
         VALUES (?, ?, ?, 'orcamento', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        company.id,
        number,
        order.client_id,
        order.total_cents,
        user.id,
        // A cópia é um orçamento novo: validade padrão a partir de hoje.
        defaultValidUntil(),
        Number(order.frete_cents) || 0,
        Number(order.servicos_cents) || 0,
        order.observacoes ?? null,
        order.payment_terms ?? null,
        order.vendedor_nome ?? null,
        Number(order.comissao_pct) || 0,
      ),
    ...items.map((item) =>
      db
        .prepare(
          `INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents, price_source, list_price_cents, discount_pct)
           VALUES ((SELECT id FROM orders WHERE number = ? AND company_id = ?), ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          number,
          company.id,
          item.product_id,
          item.description,
          item.unit,
          item.quantity,
          item.unit_price_cents,
          item.price_source ?? null,
          item.list_price_cents ?? null,
          item.discount_pct ?? null,
        ),
    ),
  ]);

  const saved = await get("SELECT id FROM orders WHERE number = ? AND company_id = ?", [
    number,
    company.id,
  ]);
  revalidatePath("/pedidos");
  redirect(`/pedidos/${saved.id}?ok=duplicado`);
}

// "Repetir pedido": orçamento novo com os itens de um pedido (ou do último pedido do
// cliente), com preços recalculados pela tabela atual. Diferente de Duplicar, que copia
// os preços. Se não der, volta para a tela de origem com o motivo.
export async function repeatOrder(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const db = await getDB();
  const scope = { companyId: company.id, userId: user.id };
  const orderId = Number(formData.get("orderId"));
  const clientId = Number(formData.get("clientId"));

  const result = orderId
    ? await repeatOrderCore(db, { ...scope, orderId })
    : await repeatLastOrderCore(db, { ...scope, clientId });

  if (!result.ok) {
    if (formData.get("origem") === "radar") {
      const { days, sort } = parseInactiveParams({ dias: formData.get("dias"), ordem: formData.get("ordem") });
      redirect(`/clientes/inativos?dias=${days}&ordem=${sort}&erro=${result.reason}`);
    }
    if (result.reason === "not_found") redirect("/pedidos");
    redirect(orderId ? `/pedidos/${orderId}?erro=${result.reason}` : `/clientes/${clientId}?erro=${result.reason}`);
  }

  revalidatePath("/pedidos");
  redirect(`/pedidos/${result.id}`);
}

// Cria o link público do PDF para mandar ao cliente no WhatsApp.
export async function createShareLink(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const id = Number(formData.get("id"));
  const db = await getDB();

  const result = await regenerateShareToken(db, { companyId: company.id, orderId: id, onlyIfMissing: true });
  if (!result.ok) redirect("/pedidos");

  revalidatePath(`/pedidos/${id}`);
  redirect(`/pedidos/${id}?ok=link`);
}

// Troca o link público: o endereço anterior para de funcionar na hora.
export async function regenerateShareLink(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const id = Number(formData.get("id"));
  const db = await getDB();

  const result = await regenerateShareToken(db, { companyId: company.id, orderId: id });
  if (!result.ok) redirect("/pedidos");

  revalidatePath(`/pedidos/${id}`);
  revalidatePath("/pedidos");
  redirect(`/pedidos/${id}?ok=link-novo`);
}

// Revoga o link público: quem tinha o endereço deixa de ver, baixar e aprovar.
export async function revokeShareLink(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const id = Number(formData.get("id"));
  const db = await getDB();

  const result = await revokeShareToken(db, { companyId: company.id, orderId: id });
  if (!result.ok) redirect("/pedidos");

  revalidatePath(`/pedidos/${id}`);
  revalidatePath("/pedidos");
  redirect(`/pedidos/${id}?ok=link-revogado`);
}

export async function createClientQuick(input) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const text = (value) => String(value ?? "").trim();
  const name = text(input?.name);
  if (!name) return { ok: false, error: "Preencha o nome do cliente." };
  if (name.length > 120) return { ok: false, error: "Nome muito longo." };

  try {
    const result = await run(
      "INSERT INTO clients (company_id, name, phone, document, address) VALUES (?, ?, ?, ?, ?)",
      [company.id, name, text(input?.phone), text(input?.document), text(input?.address)],
    );

    revalidatePath("/clientes");
    revalidatePath("/pedidos/novo");
    return { ok: true, client: { id: Number(result.meta.last_row_id), name } };
  } catch {
    return { ok: false, error: "Não foi possível cadastrar o cliente." };
  }
}

// Volta para a lista mantendo filtro, busca e página (só parâmetros conhecidos).
function listReturnPath(raw, extra) {
  const source = new URLSearchParams(String(raw ?? "").replace(/^\?/, ""));
  const params = new URLSearchParams();
  for (const key of ["status", "q", "pagina"]) {
    const value = source.get(key);
    if (value) params.set(key, value.slice(0, 80));
  }
  for (const [key, value] of Object.entries(extra)) params.set(key, String(value));
  return `/pedidos?${params.toString()}`;
}

export async function changeStatus(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const orderId = Number(formData.get("orderId"));
  const target = String(formData.get("status") ?? "");
  const stayOnList = formData.get("returnTo") === "/pedidos";
  const listQuery = formData.get("returnQuery");
  const pathFor = (extra) =>
    stayOnList
      ? listReturnPath(listQuery, { ...extra, pedido: orderId })
      : `/pedidos/${orderId}${extra.erro ? `?erro=${extra.erro}` : ""}`;

  const db = await getDB();
  const result = await changeOrderStatusCore(db, {
    companyId: company.id,
    orderId,
    target,
    userId: user.id,
  });

  if (!result.ok) {
    if (result.reason === "not_found") redirect("/pedidos");
    if (result.reason === "stock") redirect(pathFor({ erro: "estoque" }));
    // Transição fora do fluxo (ex.: cancelar pedido entregue) ou outra pessoa mudou
    // o pedido no mesmo instante: nada foi aplicado ao estoque.
    redirect(pathFor({ erro: "conflito" }));
  }

  revalidatePath("/pedidos");
  revalidatePath(`/pedidos/${orderId}`);
  revalidatePath("/catalogo");
  revalidatePath("/relatorios");
  revalidatePath("/financeiro");
  redirect(stayOnList ? pathFor({ ok: "status" }) : `/pedidos/${orderId}`);
}

// "Converter em Pedido": orçamento aberto vira pedido aprovado em 1 clique, com a guarda
// atômica de status e a conferência de saldo de estoque na mesma instrução.
export async function convertToOrder(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);
  const orderId = Number(formData.get("orderId"));
  const db = await getDB();

  const result = await convertQuoteToOrderCore(db, { companyId: company.id, orderId, userId: user.id });
  if (!result.ok) {
    if (result.reason === "not_found") redirect("/pedidos");
    if (result.reason === "stock") redirect(`/pedidos/${orderId}?erro=estoque-conversao`);
    redirect(`/pedidos/${orderId}?erro=conflito`);
  }

  revalidatePath("/pedidos");
  revalidatePath(`/pedidos/${orderId}`);
  revalidatePath("/financeiro");
  redirect(`/pedidos/${orderId}?ok=convertido`);
}
