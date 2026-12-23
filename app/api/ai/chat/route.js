import { reportServerStatus } from "@/lib/report-error";
import { getUser } from "@/lib/auth";
import { getActiveCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import {
  getCurrentMonthKey,
  resolveAiQuota,
  resolveGumoIAConfig,
  runFlowGumoIAChat,
} from "@/lib/gumo-ia";
import { getCompanyAccess } from "@/lib/roles";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getUser();
  if (!user) {
    return Response.json({ error: "Faça login para usar a Gumô IA." }, { status: 401 });
  }

  const config = await resolveGumoIAConfig();
  // Cota da empresa ativa (companies.ai_monthly_limit, com fallback para
  // GUMO_IA_MONTHLY_LIMIT), a mesma regra aplicada no POST.
  let quota = { scope: "user", used: 0, limit: config.monthlyLimit };

  try {
    const db = await getDB();
    const company = await getActiveCompany(user.id);
    quota = await resolveAiQuota(db, {
      companyId: company?.id ?? null,
      userEmail: user.email,
      monthKey: getCurrentMonthKey(),
      defaultLimit: config.monthlyLimit,
    });
  } catch {
    // Mantém o padrão acima.
  }

  return Response.json({
    configured: config.configured,
    enabled: config.enabled,
    model: config.model,
    usedThisMonth: quota.used,
    monthlyLimit: quota.limit,
    quotaScope: quota.scope,
  });
}

export async function POST(request) {
  const user = await getUser();
  if (!user) {
    return Response.json({ error: "Faça login para usar a Gumô IA." }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const message = String(body?.message ?? body?.prompt ?? "").trim();
  const history = Array.isArray(body?.history) ? body.history : [];
  const pathname = String(body?.pathname || "/pedidos").slice(0, 120);

  let db = null;
  let company = null;
  let access = null; // sem acesso confirmado, a IA não recebe faturamento

  try {
    db = await getDB();
    company = await getActiveCompany(user.id);
    if (company?.id) {
      access = await getCompanyAccess(user, company.id);
    }
  } catch {
    // Segue com fallback seguro para que a resposta de configuração/erro seja clara.
  }

  const result = await runFlowGumoIAChat({
    message,
    history,
    db,
    companyId: company?.id ?? null,
    companyName: company?.name || "",
    userEmail: user.email,
    userName: user.name || "",
    userRole: access?.role,
    permissions: access?.permissions,
    pathname,
  });

  if (!result.enabled) {
    return Response.json(
      {
        error: result.error,
        configured: result.configured,
        enabled: false,
        model: result.model,
        usedThisMonth: result.usedThisMonth,
        monthlyLimit: result.monthlyLimit,
      },
      { status: 403 },
    );
  }

  if (!result.configured) {
    return Response.json({
      reply: result.reply,
      model: result.model,
      configured: false,
      enabled: true,
      usedThisMonth: result.usedThisMonth,
      monthlyLimit: result.monthlyLimit,
    });
  }

  if (result.error) {
    reportServerStatus(result.statusCode || 502, `Gumô IA: ${result.error}`, {
      route: "/api/ai/chat",
      method: "POST",
      headers: request.headers,
    });
    return Response.json(
      {
        error: result.error,
        model: result.model,
        configured: result.configured,
        enabled: result.enabled,
        usedThisMonth: result.usedThisMonth,
        monthlyLimit: result.monthlyLimit,
      },
      { status: result.statusCode || 502 },
    );
  }

  return Response.json({
    reply: result.reply,
    model: result.model,
    configured: true,
    enabled: true,
    usedThisMonth: result.usedThisMonth,
    monthlyLimit: result.monthlyLimit,
  });
}
