import { getUser } from "@/lib/auth";
import { backupFileName } from "@/lib/backup";
import { exportCompanyBackup } from "@/lib/company-backup";
import { requireCompany } from "@/lib/company";
import { getDB } from "@/lib/db";
import { denyUnless } from "@/lib/permissions";
import { getCompanyAccess } from "@/lib/roles";

export const dynamic = "force-dynamic";

// Backup completo (.json) da empresa em uso, só para donos.
export async function GET() {
  const user = await getUser();
  if (!user) return new Response("Faça login para continuar.", { status: 401 });
  const company = await requireCompany(user.id);
  const denied = denyUnless(await getCompanyAccess(user, company.id), "configuracoes");
  if (denied) return denied;

  return new Response(JSON.stringify(await exportCompanyBackup(await getDB(), company.id)), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${backupFileName(company.name, "json")}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
