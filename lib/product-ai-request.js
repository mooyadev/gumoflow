// Entrada comum das rotas de IA da foto do produto (servidor): sessão, módulo de catálogo,
// empresa ativa e a foto (enviada agora ou já salva no produto, no R2/D1 ou em public/).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getUser } from "./auth.js";
import { getActiveCompany } from "./company.js";
import { get, getDB } from "./db.js";
import { validateAiUpload } from "./product-ai.js";
import { getPhotoBucket, loadProductPhoto } from "./product-photo-store.js";
import { reportServerStatus } from "./report-error.js";
import { canUseModule } from "./roles.js";

async function runtimeEnv() {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return env ?? {};
  } catch {
    return {};
  }
}

async function loadStaticImage(url, request, env) {
  try {
    if (env?.ASSETS) {
      const res = await env.ASSETS.fetch(new URL(url, request.url));
      if (res.ok) {
        return { bytes: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get("content-type") || "image/jpeg" };
      }
    }
  } catch {
    // Segue para a leitura local (Node).
  }
  try {
    const rel = String(url).replace(/^\/+/, "");
    const file = await readFile(path.join(process.cwd(), "public", rel));
    return { bytes: new Uint8Array(file), mime: rel.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg" };
  } catch {
    return null;
  }
}

const json = (body, status) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * → { ok: true, db, env, user, company, bytes, mime } | { ok: false, response }
 */
export async function readPhotoAiRequest(request) {
  const user = await getUser();
  if (!user) return { ok: false, response: json({ ok: false, error: "Faça login para continuar.", retryable: false }, 401) };

  const company = await getActiveCompany(user.id);
  if (!company || !(await canUseModule(user.id, company.id, "catalogo"))) {
    return {
      ok: false,
      response: json({ ok: false, error: "Seu usuário não pode editar o catálogo.", retryable: false }, 403),
    };
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return { ok: false, response: json({ ok: false, error: "Envio inválido.", retryable: false }, 400) };
  }

  const env = await runtimeEnv();
  const db = await getDB();
  const uploaded = formData.get("photo");
  if (uploaded && typeof uploaded !== "string" && uploaded.size > 0) {
    const checked = validateAiUpload(uploaded);
    if (!checked.ok) return { ok: false, response: json({ ok: false, error: checked.error, retryable: false }, 400) };
    return {
      ok: true,
      db,
      env,
      user,
      company,
      bytes: new Uint8Array(await uploaded.arrayBuffer()),
      mime: uploaded.type,
    };
  }

  // Sem arquivo: usa a foto já salva no produto da empresa.
  const productId = Number(formData.get("productId"));
  if (Number.isInteger(productId) && productId > 0) {
    const saved = await loadProductPhoto({ db, bucket: getPhotoBucket(env), companyId: company.id, productId });
    if (saved) return { ok: true, db, env, user, company, bytes: saved.bytes, mime: saved.mime };
    const row = await get("SELECT image_url FROM products WHERE id = ? AND company_id = ?", [productId, company.id]);
    if (row?.image_url && String(row.image_url).startsWith("/")) {
      const image = await loadStaticImage(row.image_url, request, env);
      if (image) return { ok: true, db, env, user, company, bytes: image.bytes, mime: image.mime };
    }
  }
  return {
    ok: false,
    response: json({ ok: false, error: "Escolha uma foto do produto.", retryable: false }, 400),
  };
}

/** Resposta padrão das rotas: sucesso ou erro com `retryable` para o botão "Tentar novamente". */
export function aiResponse(result, okBody, { request, route }) {
  if (result.ok) return json({ ok: true, ...okBody }, 200);
  if (result.code !== "not_configured") {
    reportServerStatus(result.status || 502, `IA da foto (${result.code ?? "error"})`, { route, method: "POST", headers: request.headers });
  }
  return json(
    { ok: false, error: result.error, code: result.code ?? "error", retryable: Boolean(result.retryable) },
    result.status || 502,
  );
}
