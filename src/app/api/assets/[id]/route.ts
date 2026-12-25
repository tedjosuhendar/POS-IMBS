import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal, ACC_DEPR_CODE, BANK_CODE, CASH_CODE } from "@/lib/accounting";
import { roundRp, toNum } from "@/lib/money";

// Asset Sales / Asset Disposal
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard("assets");
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    const action = str(body.action);
    if (!["SELL", "DISPOSE"].includes(action)) throw new Error("Aksi tidak valid");

    const asset = await prisma.$transaction(async (tx) => {
      const a = await tx.fixedAsset.findUniqueOrThrow({ where: { id } });
      if (a.status !== "ACTIVE") throw new Error("Aset sudah tidak aktif");
      const cost = toNum(a.cost);
      const accDep = toNum(a.accumulatedDepreciation);
      const bookValue = roundRp(cost - accDep);
      if (action === "SELL") {
        const saleValue = roundRp(num(body.saleValue));
        if (saleValue <= 0) throw new Error("Harga jual harus lebih dari 0");
        const gain = roundRp(saleValue - bookValue);
        await postJournal(tx, {
          branchId: a.branchId,
          memo: `Penjualan aset ${a.name} (${a.code})`,
          refType: "ASSET_SALE",
          refId: a.id,
          createdBy: user.id,
          lines: [
            { code: str(body.method) === "CASH" ? CASH_CODE : BANK_CODE, debit: saleValue },
            ...(accDep ? [{ code: ACC_DEPR_CODE, debit: accDep }] : []),
            { code: "1200", credit: cost },
            ...(gain > 0 ? [{ code: "4003", credit: gain }] : []),
            ...(gain < 0 ? [{ code: "6103", debit: -gain }] : []),
          ],
        });
        return tx.fixedAsset.update({ where: { id: a.id }, data: { status: "SOLD", disposedAt: new Date(), saleValue } });
      }
      await postJournal(tx, {
        branchId: a.branchId,
        memo: `Penghapusan aset ${a.name} (${a.code})`,
        refType: "ASSET_DISPOSAL",
        refId: a.id,
        createdBy: user.id,
        lines: [
          ...(accDep ? [{ code: ACC_DEPR_CODE, debit: accDep }] : []),
          ...(bookValue > 0 ? [{ code: "6103", debit: bookValue }] : []),
          { code: "1200", credit: cost },
        ],
      });
      return tx.fixedAsset.update({ where: { id: a.id }, data: { status: "DISPOSED", disposedAt: new Date() } });
    });
    return ok({ asset });
  } catch (e) {
    return errorResponse(e);
  }
}
