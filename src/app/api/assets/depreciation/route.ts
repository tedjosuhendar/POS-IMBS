import { prisma } from "@/lib/prisma";
import { errorResponse, guard, ok, str } from "@/lib/api";
import { postJournal, ACC_DEPR_CODE, DEPR_EXPENSE_CODE } from "@/lib/accounting";
import { periodKey, roundRp, toNum } from "@/lib/money";

// Auto Journal Depreciation untuk satu periode (YYYY-MM)
export async function POST(req: Request) {
  const { user, error } = await guard("assets");
  if (error) return error;
  try {
    const body = await req.json();
    const period = str(body.period);
    if (!/^\d{4}-\d{2}$/.test(period)) throw new Error("Format periode harus YYYY-MM");
    const periodDate = new Date(`${period}-01T00:00:00`);

    const result = await prisma.$transaction(async (tx) => {
      const assets = await tx.fixedAsset.findMany({ where: { status: "ACTIVE" } });
      let total = 0;
      let count = 0;
      for (const a of assets) {
        if (a.usefulLifeMonths <= 0) continue;
        if (period <= periodKey(a.purchaseDate)) continue;
        if (periodDate < a.purchaseDate) continue;
        const exists = await tx.assetDepreciation.findUnique({ where: { assetId_period: { assetId: a.id, period } } });
        if (exists) continue;
        const cost = toNum(a.cost);
        const salvage = toNum(a.salvageValue);
        const monthly = (cost - salvage) / a.usefulLifeMonths;
        const remaining = cost - salvage - toNum(a.accumulatedDepreciation);
        if (remaining <= 0.01) continue;
        const amount = roundRp(Math.min(monthly, remaining));
        const date = new Date(periodDate.getFullYear(), periodDate.getMonth() + 1, 0, 18, 0, 0);
        const entry = await postJournal(tx, {
          branchId: a.branchId,
          date,
          memo: `Penyusutan ${a.name} periode ${period}`,
          refType: "DEPRECIATION",
          refId: a.id,
          type: "DEPRECIATION",
          createdBy: user.id,
          lines: [{ code: DEPR_EXPENSE_CODE, debit: amount }, { code: ACC_DEPR_CODE, credit: amount }],
        });
        await tx.assetDepreciation.create({ data: { assetId: a.id, period, amount, journalNo: entry?.journalNo } });
        await tx.fixedAsset.update({ where: { id: a.id }, data: { accumulatedDepreciation: { increment: amount } } });
        total += amount;
        count++;
      }
      return { period, total: roundRp(total), count };
    });

    return ok(result);
  } catch (e) {
    return errorResponse(e);
  }
}
