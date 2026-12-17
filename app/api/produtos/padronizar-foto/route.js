import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getUser } from "@/lib/auth";
import { getActiveCompany } from "@/lib/company";
import { get } from "@/lib/db";
import { canManageCompany } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 4_000_000;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

// Prompt travado de estúdio: mantém o produto 100% fiel sem alterar rótulo, formato ou cores.
const STUDIO_PROMPT = [
  "You are a professional commercial e-commerce product photographer.",
  "Transform this product photo into a clean studio packshot following these strict rules:",
  "1. Preserve the product 100% faithfully: do NOT alter, rewrite, distort, or omit any label, brand text, logo, color, shape, texture, or physical proportion of the product.",
  "2. Place the product perfectly centered in a balanced 1:1 square frame with clean white margin around it.",
  "3. Replace the entire background with a pure white (#FFFFFF) clean studio backdrop, removing all clutter, hands, tables, or distracting elements.",
  "4. Apply soft, uniform softbox studio lighting with a subtle, realistic soft contact shadow directly beneath the product.",
  "5. Return only the final studio product photograph without borders, watermarks, or added text.",
].join("\n");

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function getRuntimeEnv() {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return env ?? null;
  } catch {
    return null;
  }
}

async function loadExistingProductImage(productId, companyId, request, cfEnv) {
  const row = await get(
    `SELECT p.id, p.image_url, pi.mime, pi.bytes
       FROM products p
       LEFT JOIN product_images pi ON pi.product_id = p.id
      WHERE p.id = ? AND p.company_id = ?`,
    [productId, companyId],
  );
  if (!row) return null;

  if (row.bytes) {
    const bytes =
      row.bytes instanceof ArrayBuffer ? new Uint8Array(row.bytes) : Uint8Array.from(row.bytes);
    if (bytes.length > 0) {
      return { bytes, mime: row.mime || "image/jpeg" };
    }
  }

  if (row.image_url && String(row.image_url).startsWith("/")) {
    try {
      if (cfEnv?.ASSETS) {
        const res = await cfEnv.ASSETS.fetch(new URL(row.image_url, request.url));
        if (res.ok) {
          return {
            bytes: new Uint8Array(await res.arrayBuffer()),
            mime: res.headers.get("content-type") || "image/jpeg",
          };
        }
      }
    } catch {
      // Segue para leitura local em ambiente Node.
    }

    try {
      const cleanRel = String(row.image_url).replace(/^\/+/, "");
      const file = await readFile(path.join(process.cwd(), "public", cleanRel));
      return {
        bytes: new Uint8Array(file),
        mime: cleanRel.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function POST(request) {
  const user = await getUser();
  if (!user) {
    return Response.json({ ok: false, error: "Faça login para continuar." }, { status: 401 });
  }

  const company = await getActiveCompany(user.id);
  if (!company || !(await canManageCompany(user.id, company.id))) {
    return Response.json(
      { ok: false, error: "Só o dono da empresa pode padronizar fotos." },
      { status: 403 },
    );
  }

  const cfEnv = await getRuntimeEnv();
  const apiKey = String(cfEnv?.GEMINI_API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return Response.json(
      { ok: false, error: "Chave de IA ainda não configurada no servidor." },
      { status: 503 },
    );
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ ok: false, error: "Envio inválido." }, { status: 400 });
  }

  let inputBytes = null;
  let inputMime = "image/jpeg";

  const uploaded = formData.get("photo");
  if (uploaded && typeof uploaded !== "string" && uploaded.size > 0) {
    if (!ALLOWED_TYPES.has(uploaded.type)) {
      return Response.json(
        { ok: false, error: "Use uma imagem JPG, PNG ou WebP." },
        { status: 400 },
      );
    }
    if (uploaded.size > MAX_UPLOAD_BYTES) {
      return Response.json(
        { ok: false, error: "A imagem é muito grande. Use até 4 MB." },
        { status: 400 },
      );
    }
    inputBytes = new Uint8Array(await uploaded.arrayBuffer());
    inputMime = uploaded.type;
  } else {
    const productId = Number(formData.get("productId"));
    if (Number.isInteger(productId) && productId > 0) {
      const existing = await loadExistingProductImage(productId, company.id, request, cfEnv);
      if (existing) {
        inputBytes = existing.bytes;
        inputMime = existing.mime;
      }
    }
  }

  if (!inputBytes || inputBytes.length === 0) {
    return Response.json(
      { ok: false, error: "Escolha uma foto do produto para padronizar." },
      { status: 400 },
    );
  }

  const model = String(
    cfEnv?.GEMINI_IMAGE_MODEL || process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image",
  ).trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let geminiRes;
  try {
    geminiRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: STUDIO_PROMPT },
              {
                inlineData: {
                  mimeType: inputMime,
                  data: bytesToBase64(inputBytes),
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: { aspectRatio: "1:1" },
        },
      }),
    });
  } catch {
    return Response.json(
      { ok: false, error: "Não foi possível conectar ao serviço de IA. Tente novamente." },
      { status: 502 },
    );
  }

  let payload = null;
  try {
    payload = await geminiRes.json();
  } catch {
    payload = null;
  }

  if (!geminiRes.ok) {
    const apiMessage = payload?.error?.message;
    return Response.json(
      {
        ok: false,
        error: apiMessage
          ? `Não foi possível padronizar a foto agora (${apiMessage}).`
          : "Não foi possível padronizar a foto agora. Tente novamente em instantes.",
      },
      { status: 502 },
    );
  }

  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  const imagePart = parts.find((part) => part?.inlineData?.data || part?.inline_data?.data);
  const inline = imagePart?.inlineData ?? imagePart?.inline_data;

  if (!inline?.data) {
    return Response.json(
      {
        ok: false,
        error: "A IA não retornou uma imagem padronizada. Tente outra foto com o produto bem visível.",
      },
      { status: 422 },
    );
  }

  const outMime = inline.mimeType || inline.mime_type || "image/png";
  return Response.json({
    ok: true,
    image: `data:${outMime};base64,${inline.data}`,
    mime: outMime,
  });
}
