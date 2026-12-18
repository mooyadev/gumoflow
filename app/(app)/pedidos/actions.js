"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireCompany } from "@/lib/company";
import { all, get, getDB, run } from "@/lib/db";
import { insertOrderWithNumber } from "@/lib/order-number";
import { stockStatements } from "@/lib/stock";
import { nextStatus } from "@/lib/status";

export async function createOrder(input) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const clientId = Number(input?.clientId);
  const rawItems = Array.isArray(input?.items) ? input.items : [];

  if (!Number.isInteger(clientId) || clientId <= 0) {
    return { ok: false, error: "Escolha um cliente." };
  }

  if (
    !(await get("SELECT id FROM clients WHERE id = ? AND company_id = ? AND active = 1", [
      clientId,
      company.id,
    ]))
  ) {
    return { ok: false, error: "Cliente não encontrado ou desativado." };
  }
  if (rawItems.length === 0) return { ok: false, error: "Adicione pelo menos um item." };

  try {
    const items = [];
    let totalCents = 0;

    for (const raw of rawItems) {
      const quantity = Number(raw?.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1000000) {
        throw new Error("Quantidade inválida.");
      }
      const product = await get(
        "SELECT id, name, unit, price_cents FROM products WHERE id = ? AND company_id = ? AND active = 1",
        [Number(raw?.productId), company.id],
      );
      if (!product) throw new Error("Um dos produtos não está mais disponível.");

      totalCents += product.price_cents * quantity;
      items.push({ ...product, quantity });
    }

    const db = await getDB();

    // Número sequencial com retry automático em conflito UNIQUE (criações simultâneas).
    const number = await insertOrderWithNumber(db, company.id, (number) => [
      db
        .prepare(
          "INSERT INTO orders (company_id, number, client_id, status, total_cents, created_by) VALUES (?, ?, ?, 'orcamento', ?, ?)",
        )
        .bind(company.id, number, clientId, totalCents, user.id),
      ...items.map((item) =>
        db
          .prepare(
            "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES ((SELECT id FROM orders WHERE number = ? AND company_id = ?), ?, ?, ?, ?, ?)",
          )
          .bind(number, company.id, item.id, item.name, item.unit, item.quantity, item.price_cents),
      ),
    ]);

    const saved = await get("SELECT id FROM orders WHERE number = ? AND company_id = ?", [
      number,
      company.id,
    ]);
    revalidatePath("/pedidos");
    return { ok: true, id: Number(saved.id) };
  } catch (error) {
    return { ok: false, error: error.message || "Não foi possível salvar o orçamento." };
  }
}

// Edita um pedido que ainda não saiu para separação.
// Os preços vêm do banco; o total é recalculado no servidor.
export async function updateOrder(orderId, input) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const id = Number(orderId);
  const clientId = Number(input?.clientId);
  const rawItems = Array.isArray(input?.items) ? input.items : [];

  const order = await get(
    "SELECT id, status, client_id FROM orders WHERE id = ? AND company_id = ?",
    [id, company.id],
  );
  if (!order) return { ok: false, error: "Pedido não encontrado." };
  // Até "aprovado" o estoque ainda não saiu. Depois disso o pedido não muda.
  if (!["orcamento", "aprovado"].includes(order.status)) {
    return {
      ok: false,
      error: "Este pedido já saiu do estoque e não pode ser editado. Use Duplicar para criar um novo.",
    };
  }

  if (!Number.isInteger(clientId) || clientId <= 0) {
    return { ok: false, error: "Escolha um cliente." };
  }
  // Cliente desativado continua valendo se já é o cliente deste orçamento.
  if (
    !(await get(
      "SELECT id FROM clients WHERE id = ? AND company_id = ? AND (active = 1 OR id = ?)",
      [clientId, company.id, order.client_id],
    ))
  ) {
    return { ok: false, error: "Cliente não encontrado ou desativado." };
  }
  if (rawItems.length === 0) return { ok: false, error: "Adicione pelo menos um item." };

  try {
    const previous = await all("SELECT product_id FROM order_items WHERE order_id = ?", [id]);
    const alreadyInOrder = new Set(previous.map((row) => row.product_id));

    const items = [];
    let totalCents = 0;

    for (const raw of rawItems) {
      const quantity = Number(raw?.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1000000) {
        throw new Error("Quantidade inválida.");
      }
      const product = await get(
        "SELECT id, name, unit, price_cents, active FROM products WHERE id = ? AND company_id = ?",
        [Number(raw?.productId), company.id],
      );
      // Produto desativado continua no orçamento se já estava nele.
      if (!product || (product.active !== 1 && !alreadyInOrder.has(product.id))) {
        throw new Error("Um dos produtos não está mais disponível.");
      }

      totalCents += product.price_cents * quantity;
      items.push({ ...product, quantity });
    }

    const db = await getDB();
    const statements = [
      db.prepare("DELETE FROM order_items WHERE order_id = ?").bind(id),
      ...items.map((item) =>
        db
          .prepare(
            "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .bind(id, item.id, item.name, item.unit, item.quantity, item.price_cents),
      ),
      db
        .prepare(
          "UPDATE orders SET client_id = ?, total_cents = ?, updated_at = datetime('now') WHERE id = ?",
        )
        .bind(clientId, totalCents, id),
    ];

    await db.batch(statements);

    revalidatePath("/pedidos");
    revalidatePath(`/pedidos/${id}`);
    return { ok: true, id };
  } catch (error) {
    return { ok: false, error: error.message || "Não foi possível salvar as alterações." };
  }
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
    `SELECT product_id, description, unit, quantity, unit_price_cents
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
        "INSERT INTO orders (company_id, number, client_id, status, total_cents, created_by) VALUES (?, ?, ?, 'orcamento', ?, ?)",
      )
      .bind(company.id, number, order.client_id, order.total_cents, user.id),
    ...items.map((item) =>
      db
        .prepare(
          "INSERT INTO order_items (order_id, product_id, description, unit, quantity, unit_price_cents) VALUES ((SELECT id FROM orders WHERE number = ? AND company_id = ?), ?, ?, ?, ?, ?)",
        )
        .bind(
          number,
          company.id,
          item.product_id,
          item.description,
          item.unit,
          item.quantity,
          item.unit_price_cents,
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

// Cria o link público do PDF para mandar ao cliente no WhatsApp.
export async function createShareLink(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const id = Number(formData.get("id"));
  const order = await get("SELECT id, share_token FROM orders WHERE id = ? AND company_id = ?", [
    id,
    company.id,
  ]);
  if (!order) redirect("/pedidos");

  if (!order.share_token) {
    const token = randomBytes(18).toString("hex");
    await run("UPDATE orders SET share_token = ? WHERE id = ?", [token, id]);
  }

  revalidatePath(`/pedidos/${id}`);
  redirect(`/pedidos/${id}?ok=link`);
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

export async function changeStatus(formData) {
  const user = await requireUser();
  const company = await requireCompany(user.id);

  const orderId = Number(formData.get("orderId"));
  const target = String(formData.get("status") ?? "");
  const stayOnList = formData.get("returnTo") === "/pedidos";
  const fallbackPath = stayOnList ? "/pedidos" : `/pedidos/${orderId}`;
  const stockErrorPath = stayOnList
    ? `/pedidos?erro=estoque&pedido=${orderId}`
    : `/pedidos/${orderId}?erro=estoque`;

  const order = await get("SELECT id, status FROM orders WHERE id = ? AND company_id = ?", [
    orderId,
    company.id,
  ]);
  if (!order) redirect("/pedidos");
  if (target !== "cancelado" && nextStatus(order.status) !== target) {
    redirect(fallbackPath);
  }

  const items = await all(
    "SELECT product_id, quantity FROM order_items WHERE order_id = ? AND product_id IS NOT NULL",
    [orderId],
  );

  const alreadyOut = (
    await get("SELECT COUNT(*) AS c FROM stock_movements WHERE order_id = ? AND delta < 0", [
      orderId,
    ])
  ).c;

  const db = await getDB();
  const statements = [];

  if (target === "separacao") {
    for (const item of items) {
      const product = await get("SELECT stock FROM products WHERE id = ?", [item.product_id]);
      if (!product || product.stock < item.quantity) {
        redirect(stockErrorPath);
      }
      for (const statement of stockStatements({
        productId: item.product_id,
        delta: -item.quantity,
        reason: "Separação de pedido",
        orderId,
        userId: user.id,
      })) {
        statements.push(db.prepare(statement.sql).bind(...statement.params));
      }
    }
  } else if (target === "cancelado" && alreadyOut > 0) {
    for (const item of items) {
      for (const statement of stockStatements({
        productId: item.product_id,
        delta: item.quantity,
        reason: "Estorno de cancelamento",
        orderId,
        userId: user.id,
      })) {
        statements.push(db.prepare(statement.sql).bind(...statement.params));
      }
    }
  }

  statements.push(
    db
      .prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(target, orderId),
  );

  try {
    await db.batch(statements);
  } catch {
    redirect(stockErrorPath);
  }

  revalidatePath("/pedidos");
  revalidatePath(`/pedidos/${orderId}`);
  revalidatePath("/catalogo");
  revalidatePath("/relatorios");
  redirect(stayOnList ? `/pedidos?ok=status&pedido=${orderId}` : `/pedidos/${orderId}`);
}
