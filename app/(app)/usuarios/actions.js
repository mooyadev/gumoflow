"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser, SESSION_COOKIE } from "@/lib/auth";
import { get, getDB, run } from "@/lib/db";
import { hashPassword } from "@/lib/password";

const THIRTY_DAYS = 60 * 60 * 24 * 30;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text = (value) => String(value ?? "").trim();

// Convite novo: só o dono do Gumô Flow cria login de cliente.
export async function createInvite(formData) {
  const user = await requireUser();
  if (!user.isOwner) redirect("/pedidos");

  const email = text(formData.get("email")).toLowerCase().slice(0, 160);
  const name = text(formData.get("name")).slice(0, 80);
  const companyId = Number(formData.get("companyId")) || 0;

  // Empresa existente: a pessoa entra nela em vez de criar uma nova.
  let targetCompany = null;
  if (companyId > 0) {
    targetCompany = await get("SELECT id, name FROM companies WHERE id = ?", [companyId]);
    if (!targetCompany) redirect("/usuarios?erro=empresa");
  }
  const companyName = targetCompany
    ? String(targetCompany.name ?? "")
    : text(formData.get("company")).slice(0, 80);

  if (!EMAIL.test(email)) redirect("/usuarios?erro=email");
  if (await get("SELECT id FROM users WHERE email = ?", [email])) {
    redirect("/usuarios?erro=existe");
  }
  if (
    await get(
      "SELECT token FROM invites WHERE email = ? AND used_at IS NULL AND created_at > datetime('now', '-30 days')",
      [email],
    )
  ) {
    redirect("/usuarios?erro=pendente");
  }

  const token = randomBytes(24).toString("hex");

  await run(
    "INSERT INTO invites (token, email, name, company_name, company_id, created_by) VALUES (?, ?, ?, ?, ?, ?)",
    [token, email, name, companyName, targetCompany?.id ?? null, user.id],
  );

  revalidatePath("/usuarios");
  redirect(`/usuarios?ok=convite&token=${token}`);
}

// Cancela um convite que ainda não foi aceito: o link deixa de funcionar.
export async function cancelInvite(formData) {
  const user = await requireUser();
  if (!user.isOwner) redirect("/pedidos");

  const token = text(formData.get("token"));
  await run("DELETE FROM invites WHERE token = ? AND used_at IS NULL", [token]);

  revalidatePath("/usuarios");
  redirect("/usuarios?ok=cancelado");
}

// Apaga o login de um cliente. Se ele só usa empresa dos outros, perde o acesso.
// Se é dono de empresas, os dados dessas empresas também são apagados.
export async function deleteLogin(formData) {
  const user = await requireUser();
  if (!user.isOwner) redirect("/pedidos");

  const id = Number(formData.get("id"));
  const target = Number.isInteger(id)
    ? await get("SELECT id, is_owner FROM users WHERE id = ?", [id])
    : null;

  if (!target) redirect("/usuarios?erro=sumiu");
  if (target.id === user.id || target.is_owner) redirect("/usuarios?erro=dono");

  // A empresa de um login só pode sumir se ninguém mais a usa.
  const sharedWithOthers = await get(
    `SELECT 1 AS found
       FROM companies c
       JOIN company_users m ON m.company_id = c.id
      WHERE c.user_id = ? AND m.user_id <> ?
      LIMIT 1`,
    [id, id],
  );
  if (sharedWithOthers) redirect("/usuarios?erro=compartilhada");

  const targetEmail = await get("SELECT email FROM users WHERE id = ?", [id]);

  const db = await getDB();
  const theirProducts =
    "SELECT id FROM products WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)";
  const theirOrders =
    "SELECT id FROM orders WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)";

  // A ordem importa: as tabelas filhas não têm ON DELETE CASCADE.
  await db.batch([
    db.prepare("UPDATE orders SET created_by = NULL WHERE created_by = ?").bind(id),
    db.prepare("UPDATE stock_movements SET created_by = NULL WHERE created_by = ?").bind(id),
    db.prepare(`DELETE FROM stock_movements WHERE product_id IN (${theirProducts})`).bind(id),
    db.prepare(`DELETE FROM order_items WHERE order_id IN (${theirOrders})`).bind(id),
    db.prepare(`DELETE FROM product_images WHERE product_id IN (${theirProducts})`).bind(id),
    db.prepare("DELETE FROM orders WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)").bind(id),
    db.prepare("DELETE FROM products WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)").bind(id),
    db.prepare("DELETE FROM clients WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)").bind(id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
    // Tira o acesso às empresas compartilhadas, sem apagar os dados delas.
    db.prepare("DELETE FROM company_users WHERE user_id = ?").bind(id),
    db.prepare(
      "DELETE FROM company_users WHERE company_id IN (SELECT id FROM companies WHERE user_id = ?)",
    ).bind(id),
    db.prepare("DELETE FROM companies WHERE user_id = ?").bind(id),
    // Some o histórico de convites do login apagado.
    db.prepare("DELETE FROM invites WHERE email = ?").bind(targetEmail?.email ?? ""),
    db.prepare("DELETE FROM users WHERE id = ?").bind(id),
  ]);

  revalidatePath("/usuarios");
  redirect("/usuarios?ok=excluido");
}

// Convite aceito: qualquer pessoa com o link cria a própria senha.
export async function acceptInvite(formData) {
  const token = String(formData.get("token") ?? "");
  const back = `/convite/${token}`;

  const invite = await get(
    "SELECT * FROM invites WHERE token = ? AND used_at IS NULL AND created_at > datetime('now', '-30 days')",
    [token],
  );
  if (!invite) redirect(`${back}?erro=valido`);

  const password = String(formData.get("password") ?? "");
  if (password.length < 8) redirect(`${back}?erro=curta`);

  if (await get("SELECT id FROM users WHERE email = ?", [invite.email])) {
    await run("UPDATE invites SET used_at = datetime('now') WHERE token = ?", [token]);
    redirect(`${back}?erro=usado`);
  }

  const name = text(formData.get("name")).slice(0, 80) || invite.name || invite.email.split("@")[0];

  // Convite para empresa existente: entra como membro, sem criar empresa.
  const targetCompany = invite.company_id
    ? await get("SELECT id FROM companies WHERE id = ?", [invite.company_id])
    : null;
  if (invite.company_id && !targetCompany) redirect(`${back}?erro=empresa`);

  const companyName =
    text(formData.get("company")).slice(0, 80) || invite.company_name || "Minha empresa";

  const db = await getDB();
  const passwordHash = await hashPassword(password);

  const statements = [
    db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)").bind(
      name,
      invite.email,
      passwordHash,
    ),
  ];

  if (targetCompany) {
    statements.push(
      db
        .prepare(
          "INSERT INTO company_users (company_id, user_id) SELECT ?, id FROM users WHERE email = ?",
        )
        .bind(targetCompany.id, invite.email),
    );
  } else {
    statements.push(
      db
        .prepare("INSERT INTO companies (user_id, name) SELECT id, ? FROM users WHERE email = ?")
        .bind(companyName, invite.email),
    );
  }

  statements.push(
    db.prepare("UPDATE invites SET used_at = datetime('now') WHERE token = ?").bind(token),
  );

  await db.batch(statements);

  const created = await get("SELECT id FROM users WHERE email = ?", [invite.email]);
  if (!created) redirect(`${back}?erro=valido`);

  const sessionToken = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + THIRTY_DAYS * 1000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19);

  await run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", [
    sessionToken,
    created.id,
    expiresAt,
  ]);

  (await cookies()).set(SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: THIRTY_DAYS,
    secure: process.env.NODE_ENV === "production",
  });

  redirect("/pedidos");
}
