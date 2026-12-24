import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { roundRp } from "@/lib/money";

export async function POST(req: Request) {
  const { error } = await guard("finance");
  if (error) return error;
  try {
    const body = await req.json();
    const name = str(body.name);
    const period = str(body.period);
    const amount = roundRp(num(body.amount));
    const branchId = str(body.branchId) || null;
    if (!name || !/^\d{4}-\d{2}$/.test(period)) throw new Error("Nama dan periode (YYYY-MM) wajib diisi");
    if (amount <= 0) throw new Error("Anggaran harus lebih dari 0");
    const branch = branchId ? await prisma.branch.findUnique({ where: { id: branchId } }) : null;
    const code = `BGT-${branch?.code || "HQ"}-${period}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const budget = await prisma.budget.create({
      data: { code, name, period, branchId, costCenter: str(body.costCenter) || "OPERASIONAL", amount },
    });
    return ok({ budget });
  } catch (e) {
    return errorResponse(e);
  }
}
