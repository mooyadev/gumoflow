import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, get, getDB } from "@/lib/db";
import { loadProductTiers } from "@/lib/pricing";
import { orderNumber } from "@/lib/format";
import { quoteValidUntil } from "@/lib/order-commercial";
import { can } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";
import NewOrderForm from "../../novo/new-order-form";

export const metadata = { title: "Editar pedido — Gumô Flow" };

export default async function EditOrderPage({ params }) {
  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId)) notFound();

  const user = await requireUser();
  const company = await requireCompany(user.id);
  const access = await getCompanyAccess(user, company.id);
  const canPrice = can(access, "catalogo");
  const canSetCommission = can(access, "financeiro");
  const costColumn = canPrice ? ", p.cost_cents" : "";
  const itemCostColumn = canPrice ? ", COALESCE(p.cost_cents, 0) AS cost_cents" : "";

  const order = await get(
    `SELECT id, number, client_id, status, created_at, valid_until, frete_cents, servicos_cents, observacoes,
            payment_terms, vendedor_nome, comissao_pct
       FROM orders WHERE id = ? AND company_id = ?`,
    [orderId, company.id],
  );
  if (!order) notFound();
  // O pedido muda até a aprovação. Em "Separação" o estoque já saiu.
  if (!["orcamento", "aprovado"].includes(order.status)) redirect(`/pedidos/${orderId}`);

  // Cliente desativado continua na lista se já é o cliente deste orçamento.
  const clients = await all(
    "SELECT id, name FROM clients WHERE company_id = ? AND (active = 1 OR id = ?) ORDER BY name",
    [company.id, order.client_id],
  );
  const productRows = await all(
    `SELECT p.id, p.name, p.code, p.category, p.unit, p.price_cents, p.stock, p.image_url${costColumn},
            p.min_qty, p.pack_multiple,
            EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = p.id) AS has_image
       FROM products p
      WHERE p.company_id = ?
        AND (p.active = 1 OR p.id IN (SELECT product_id FROM order_items WHERE order_id = ?))
      ORDER BY p.name`,
    [company.id, orderId],
  );
  const rows = await all(
    `SELECT i.product_id AS id, i.quantity, i.description AS name, i.unit,
            i.unit_price_cents AS price_cents, i.price_source,
            COALESCE(p.price_cents, i.list_price_cents, i.unit_price_cents) AS base_price_cents,
            COALESCE(p.code, '') AS code, COALESCE(p.min_qty, 1) AS min_qty,
            COALESCE(p.pack_multiple, 1) AS pack_multiple,
            COALESCE(p.stock, 0) AS stock, p.image_url${itemCostColumn},
            EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = i.product_id) AS has_image
       FROM order_items i
       LEFT JOIN products p ON p.id = i.product_id
      WHERE i.order_id = ? AND i.product_id IS NOT NULL
      ORDER BY i.id`,
    [orderId],
  );
  // Linha editada no pedido continua com o preço gravado; as demais seguem a tabela do cliente.
  const tiers = await loadProductTiers(await getDB(), company.id);
  const products = productRows.map((product) => ({ ...product, tiers: tiers.get(Number(product.id)) ?? [] }));
  const items = rows.map((row) => ({
    ...row,
    tiers: tiers.get(Number(row.id)) ?? [],
    override: row.price_source === "manual" ? { mode: "price", priceCents: Number(row.price_cents) } : null,
  }));

  return (
    <>
      <Link href={`/pedidos/${orderId}`} className="back">
        ← Pedido #{orderNumber(order.number)}
      </Link>
      <div className="page-head">
        <div>
          <h1>Editar {order.status === "orcamento" ? "orçamento" : "pedido"} #{orderNumber(order.number)}</h1>
          <p className="muted">Mude o cliente, as quantidades ou os itens. O número do pedido não muda.</p>
        </div>
      </div>
      <NewOrderForm
        clients={clients}
        products={products}
        order={{
          id: order.id,
          clientId: order.client_id,
          items,
          validUntil: quoteValidUntil(order),
          freteCents: Number(order.frete_cents) || 0,
          servicosCents: Number(order.servicos_cents) || 0,
          observacoes: order.observacoes ?? "",
          paymentTerms: order.payment_terms || "",
          vendedorNome: order.vendedor_nome ?? "",
          comissaoPct: canSetCommission ? Number(order.comissao_pct) || 0 : 0,
        }}
        showMargin={canPrice}
        canEditPrice={canPrice}
        canSetCommission={canSetCommission}
      />
    </>
  );
}
