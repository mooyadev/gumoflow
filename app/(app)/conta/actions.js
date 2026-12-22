"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionSecret, requireUser, SESSION_COOKIE } from "@/lib/auth";
import { extractSessionToken, hashSessionToken } from "@/lib/auth-session-core";
import { canAccessCompany, COMPANY_COOKIE, getActiveCompany } from "@/lib/company";
import { cleanCnpj, isValidCnpj } from "@/lib/cnpj-format";
import { get, run } from "@/lib/db";
import { normalizeNtfyTopic } from "@/lib/ntfy";
import { hashPassword, verifyPassword } from "@/lib/password";
import { normalizePixKey } from "@/lib/pix";
import { newRecoveryCode, normalizeRecoveryCode } from "@/lib/recovery";
import { canManageCompany } from "@/lib/roles";
import { normalizeThemeAccent, normalizeThemeMode, normalizeUserThemePref } from "@/lib/themes";

const MAX_LOGO_BYTES = 2_000_000;
const LOGO_TYPES = new Set(["image/jpeg", "image/png"]);
const COOKIE_AGE = 60 * 60 * 24 * 365;

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

// Vale para a empresa própria e para a empresa em que a pessoa foi convidada.
async function ownCompany(userId, id) {
  if (!id) return null;
  return canAccessCompany(userId, id);
}

async function chooseCompany(id) {
  (await cookies()).set(COMPANY_COOKIE, String(id), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: COOKIE_AGE,
    secure: process.env.NODE_ENV === "production",
  });
}

export async function changePassword(formData) {
  const user = await requireUser();

  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");

  if (next.length < 8) redirect("/conta?secao=perfil&erro=curta");

  const stored = await get("SELECT password_hash FROM users WHERE id = ?", [user.id]);
  if (!stored || !(await verifyPassword(current, stored.password_hash))) {
    redirect("/conta?secao=perfil&erro=atual");
  }

  await run("UPDATE users SET password_hash = ?, password_updated_at = ? WHERE id = ?", [
    await hashPassword(next),
    new Date().toISOString(),
    user.id,
  ]);

  // Encerra as outras sessões desta conta e mantém a atual.
  const cookieValue = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  const sessionSecret = await getSessionSecret();
  const token = (await extractSessionToken(cookieValue, sessionSecret)) ?? "";
  const tokenHash = token ? await hashSessionToken(token) : "";
  await run("DELETE FROM sessions WHERE user_id = ? AND token <> ?", [user.id, tokenHash]);

  redirect("/conta?secao=perfil&ok=senha");
}

// Cria um código novo. O antigo deixa de valer. O código aparece uma vez só.
export async function createRecoveryCode() {
  const user = await requireUser();
  const code = newRecoveryCode();

  await run(
    "UPDATE users SET recovery_hash = ?, recovery_created_at = datetime('now') WHERE id = ?",
    [await hashPassword(normalizeRecoveryCode(code)), user.id],
  );

  revalidatePath("/conta");
  return { ok: true, code };
}

// Guarda o nome da empresa escolhida.
export async function saveCompany(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);

  if (!(await ownCompany(user.id, id))) redirect("/conta?secao=empresa&erro=empresa");
  if (!(await canManageCompany(user.id, id))) redirect("/conta?secao=empresa&erro=dono");

  // CNPJ opcional, gravado só com dígitos (o mesmo formato do provisionamento pelo Núcleo).
  const rawCnpj = String(formData.get("cnpj") ?? "").trim();
  const cnpj = rawCnpj ? cleanCnpj(rawCnpj) : "";
  if (rawCnpj && !isValidCnpj(rawCnpj)) redirect("/conta?secao=empresa&erro=cnpj");
  if (cnpj) {
    // O provisionamento acha a empresa pelo CNPJ: o mesmo CNPJ em duas empresas
    // poderia ligar um novo dono à empresa errada.
    const taken = await get(
      "SELECT id FROM companies WHERE cnpj = ? AND id <> ? AND archived_at IS NULL LIMIT 1",
      [cnpj, id],
    );
    if (taken) redirect("/conta?secao=empresa&erro=cnpj-em-uso");
  }

  // WhatsApp comercial (capa do catálogo): só dígitos, DDD + número.
  const rawWhatsapp = String(formData.get("whatsapp") ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (rawWhatsapp && (rawWhatsapp.length < 10 || rawWhatsapp.length > 13)) {
    redirect("/conta?secao=empresa&erro=whatsapp");
  }

  await run("UPDATE companies SET name = ?, cnpj = ?, whatsapp = ?, updated_at = datetime('now') WHERE id = ?", [
    name,
    cnpj || null,
    rawWhatsapp || null,
    id,
  ]);

  revalidatePath("/conta");
  redirect("/conta?secao=empresa&ok=empresa");
}

// Tira a empresa da lista sem apagar nada. Ela pode voltar depois.
export async function archiveCompany(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  const company = await get("SELECT id, user_id FROM companies WHERE id = ? AND archived_at IS NULL", [
    id,
  ]);
  if (!company || company.user_id !== user.id) redirect("/conta?secao=empresa&erro=empresa");

  // Pelo menos uma empresa ativa fica sempre.
  const rest = await get(
    "SELECT COUNT(*) AS n FROM companies WHERE user_id = ? AND archived_at IS NULL AND id <> ?",
    [user.id, id],
  );
  if (!rest?.n) redirect("/conta?secao=empresa&erro=ultima");

  await run("UPDATE companies SET archived_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", [
    id,
  ]);
  (await cookies()).delete(COMPANY_COOKIE);

  revalidatePath("/conta");
  revalidatePath("/pedidos");
  redirect("/conta?secao=empresa&ok=arquivada");
}

// Devolve a empresa arquivada para a lista.
export async function restoreCompany(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  const company = await get(
    "SELECT id, user_id FROM companies WHERE id = ? AND archived_at IS NOT NULL",
    [id],
  );
  if (!company || company.user_id !== user.id) redirect("/conta?secao=empresa&erro=empresa");

  await run(
    "UPDATE companies SET archived_at = NULL, updated_at = datetime('now') WHERE id = ?",
    [id],
  );

  revalidatePath("/conta");
  revalidatePath("/pedidos");
  redirect("/conta?secao=empresa&ok=restaurada");
}

// Cria outra empresa e já passa a usá-la.
export async function addCompany(formData) {
  const user = await requireUser();
  // O vendedor não cria empresa: quem manda no perfil é o dono.
  const current = await getActiveCompany(user.id);
  if (current && !(await canManageCompany(user.id, current.id))) {
    redirect("/conta?secao=empresa&erro=dono");
  }
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);

  if (!name) redirect("/conta?secao=empresa&erro=empresa");

  const result = await run("INSERT INTO companies (user_id, name) VALUES (?, ?)", [user.id, name]);
  await chooseCompany(Number(result.meta.last_row_id));

  revalidatePath("/conta");
  redirect("/conta?secao=empresa&ok=empresa");
}

// Troca o perfil ativo.
export async function setActiveCompany(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  if (!(await ownCompany(user.id, id))) redirect("/pedidos");

  await chooseCompany(id);
  revalidatePath("/pedidos");
  revalidatePath("/catalogo");
  revalidatePath("/clientes");
  redirect("/pedidos");
}

// Guarda a logo da empresa escolhida.
export async function saveCompanyLogo(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  if (!(await ownCompany(user.id, id))) {
    return { ok: false, error: "Empresa não encontrada." };
  }

  if (!(await canManageCompany(user.id, id))) {
    return { ok: false, error: "Só o dono da empresa pode trocar a logo." };
  }

  const file = formData.get("logo");
  if (!file || typeof file === "string" || file.size === 0) {
    return { ok: false, error: "Escolha uma imagem." };
  }
  if (!LOGO_TYPES.has(file.type)) {
    return { ok: false, error: "Use uma imagem JPG ou PNG." };
  }
  if (file.size > MAX_LOGO_BYTES) {
    return { ok: false, error: "A imagem é muito grande. Use até 2 MB." };
  }

  const bytes = await file.arrayBuffer();

  await run("UPDATE companies SET mime = ?, logo = ?, updated_at = datetime('now') WHERE id = ?", [
    file.type,
    bytes,
    id,
  ]);

  revalidatePath("/conta");
  return { ok: true };
}

export async function removeCompanyLogo(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  if (!(await ownCompany(user.id, id))) return { ok: false, error: "Empresa não encontrada." };
  if (!(await canManageCompany(user.id, id))) {
    return { ok: false, error: "Só o dono da empresa pode tirar a logo." };
  }

  await run(
    "UPDATE companies SET logo = NULL, mime = NULL, updated_at = datetime('now') WHERE id = ?",
    [id],
  );

  revalidatePath("/conta");
  return { ok: true };
}

// Salva as configurações de cobrança via Pix da empresa (somente dono).
export async function saveCompanyPix(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  if (!(await ownCompany(user.id, id))) redirect("/conta?secao=empresa&erro=empresa");
  if (!(await canManageCompany(user.id, id))) redirect("/conta?secao=empresa&erro=dono");

  const pixEnabled =
    formData.get("pix_enabled") === "on" || formData.get("pix_enabled") === "1" ? 1 : 0;
  const pixKeyType = String(formData.get("pix_key_type") ?? "").trim();
  const pixKey = normalizePixKey(formData.get("pix_key"), pixKeyType).slice(0, 77);
  const pixName = String(formData.get("pix_name") ?? "").trim().slice(0, 25);
  const pixCity = String(formData.get("pix_city") ?? "").trim().slice(0, 15);
  const pixOnQuote =
    formData.get("pix_on_quote") === "on" || formData.get("pix_on_quote") === "1" ? 1 : 0;

  if (pixEnabled === 1 && !pixKey) {
    redirect("/conta?secao=empresa&erro=pix_chave#pix");
  }

  await run(
    `UPDATE companies
        SET pix_enabled = ?,
            pix_key = ?,
            pix_name = ?,
            pix_city = ?,
            pix_on_quote = ?,
            updated_at = datetime('now')
      WHERE id = ?`,
    [pixEnabled, pixKey, pixName, pixCity, pixOnQuote, id],
  );

  revalidatePath("/conta");
  revalidatePath("/pedidos");
  redirect("/conta?secao=empresa&ok=pix#pix");
}

// Tópico do ntfy para avisos no celular (somente dono). Campo vazio mantém o atual:
// a tela só recebe o tópico mascarado, então não tem como reenviá-lo.
export async function saveCompanyNtfy(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  if (!(await ownCompany(user.id, id))) redirect("/conta?secao=empresa&erro=empresa");
  if (!(await canManageCompany(user.id, id))) redirect("/conta?secao=empresa&erro=dono");

  let topic = null;
  if (formData.get("remover") !== "1") {
    const raw = String(formData.get("ntfy_topic") ?? "").trim();
    if (!raw) redirect("/conta?secao=empresa#avisos");
    topic = normalizeNtfyTopic(raw);
    if (!topic) redirect("/conta?secao=empresa&erro=ntfy#avisos");
  }

  await run("UPDATE companies SET ntfy_topic = ?, updated_at = datetime('now') WHERE id = ?", [topic, id]);

  revalidatePath("/conta");
  redirect(`/conta?secao=empresa&ok=${topic ? "ntfy" : "ntfy-removido"}#avisos`);
}

// Salva a aparência e o tema da empresa (somente dono).
export async function saveCompanyTheme(formData) {
  const user = await requireUser();
  const id = parseId(formData.get("id"));

  if (!(await ownCompany(user.id, id))) redirect("/conta?secao=empresa&erro=empresa");
  if (!(await canManageCompany(user.id, id))) redirect("/conta?secao=empresa&erro=dono");

  const themeMode = normalizeThemeMode(formData.get("theme_mode"));
  const themeAccent = normalizeThemeAccent(formData.get("theme_accent"));

  await run(
    `UPDATE companies
        SET theme_mode = ?,
            theme_accent = ?,
            updated_at = datetime('now')
      WHERE id = ?`,
    [themeMode, themeAccent, id],
  );

  revalidatePath("/", "layout");
  revalidatePath("/conta");
  revalidatePath("/pedidos");
  revalidatePath("/catalogo");
  revalidatePath("/clientes");
  revalidatePath("/relatorios");
  redirect("/conta?secao=empresa&ok=tema#tema");
}

// Aparência pessoal (Claro, Escuro, Automático ou padrão da empresa).
// Qualquer login pode mudar a própria — inclusive vendedores.
export async function saveUserTheme(formData) {
  const user = await requireUser();
  const pref = normalizeUserThemePref(formData.get("theme_mode"));

  await run("UPDATE users SET theme_mode = ? WHERE id = ?", [pref, user.id]);

  revalidatePath("/", "layout");
  redirect("/conta?secao=perfil&ok=tema-pessoal#aparencia");
}
