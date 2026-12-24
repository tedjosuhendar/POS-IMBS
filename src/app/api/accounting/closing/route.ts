import { prisma } from "@/lib/prisma";
import { errorResponse, guard, ok, str } from "@/lib/api";
import { logAudit } from "@/lib/audit";

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Tutup periode akuntansi (YYYY-MM WIB). Setelah ditutup, jurnal pada periode itu ditolak.
export async function POST(req: Request) {
  const { user, error } = await guard("accounting");
  if (error) return error;
  try {
    const body = await req.json();
    const period = str(body.period);
    if (!PERIOD_RE.test(period)) throw new Error("Periode harus berformat YYYY-MM");
    let scope = str(body.scope) || "ALL";
    const branchId = str(body.branchId);
    if (scope !== "ALL") {
      if (!branchId) throw new Error("Cabang wajib dipilih untuk tutup buku per cabang");
      const branch = await prisma.branch.findUnique({ where: { id: branchId } });
      if (!branch) throw new Error("Cabang tidak ditemukan");
      scope = branchId;
    }
    const existing = await prisma.periodClosing.findUnique({ where: { period_scope: { period, scope } } });
    if (existing) throw new Error(`Periode ${period} sudah ditutup`);
    const closing = await prisma.periodClosing.create({
      data: { period, scope, closedBy: user.id, notes: str(body.notes) || null },
    });
    await logAudit(prisma, {
      userId: user.id,
      userName: user.name,
      branchId: scope === "ALL" ? null : scope,
      action: "PERIOD_CLOSE",
      entity: "PeriodClosing",
      entityId: closing.id,
      detail: { period, scope, notes: str(body.notes) || null },
    });
    return ok({ closing });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function GET() {
  const { error } = await guard("accounting");
  if (error) return error;
  const closings = await prisma.periodClosing.findMany({ orderBy: [{ period: "desc" }, { closedAt: "desc" }], take: 24 });
  return ok({ closings });
}
