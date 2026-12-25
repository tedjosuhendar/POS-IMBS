import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { moveStock } from "@/lib/inventory";
import { postJournal, COGS_CODE, INVENTORY_CODE } from "@/lib/accounting";
import { pickNo, roundRp } from "@/lib/money";
import { logAudit } from "@/lib/audit";

// Inventory Adjustment / stock opname / wastage
export async function POST(req: Request) {
  const { user, error } = await guard("inventory");
  if (error) return error;
  try {
    const body = await req.json();
    const branchId = str(body.branchId) || user.branchId || "";
    if (!branchId) throw new Error("Cabang wajib dipilih");
    assertBranch(user, branchId);
    const reason = str(body.reason) === "WASTAGE" ? "WASTAGE" : "STOCK_OPNAME";
    const items = (Array.isArray(body.items) ? body.items : [])
      .map((i: { itemId?: string; countedQty?: number }) => ({ itemId: str(i.itemId), countedQty: num(i.countedQty) }))
      .filter((i: { itemId: string; countedQty: number }) => i.itemId && i.countedQty >= 0);
    if (items.length === 0) throw new Error("Tidak ada bahan yang dihitung");

    const adjustment = await prisma.$transaction(async (tx) => {
      const adj = await tx.stockAdjustment.create({
        data: { adjNo: pickNo("ADJ"), branchId, reason, notes: str(body.notes) || null, createdBy: user.id },
      });
      let lossCost = 0;
      let gainCost = 0;
      for (const it of items) {
        const bal = await tx.stockBalance.findUnique({ where: { itemId_branchId: { itemId: it.itemId, branchId } } });
        const systemQty = bal?.qty ?? 0;
        const diff = roundRp(it.countedQty - systemQty);
        await tx.stockAdjustmentItem.create({ data: { adjustmentId: adj.id, itemId: it.itemId, systemQty, countedQty: it.countedQty, diff } });
        if (Math.abs(diff) > 0.0001) {
          const res = await moveStock(tx, {
            itemId: it.itemId,
            branchId,
            qty: diff,
            type: reason === "WASTAGE" ? "WASTAGE" : "ADJUSTMENT",
            refType: "ADJUSTMENT",
            refId: adj.id,
            note: str(body.notes) || `Penyesuaian ${adj.adjNo}`,
            createdBy: user.id,
          });
          if (diff < 0) lossCost += res.cost;
          else gainCost += res.cost;
        }
      }
      lossCost = roundRp(lossCost);
      gainCost = roundRp(gainCost);
      await postJournal(tx, {
        branchId,
        memo: `Penyesuaian persediaan ${adj.adjNo}`,
        refType: "ADJUSTMENT",
        refId: adj.id,
        createdBy: user.id,
        lines: [
          ...(lossCost ? [{ code: COGS_CODE, debit: lossCost }] : []),
          ...(lossCost ? [{ code: INVENTORY_CODE, credit: lossCost }] : []),
          ...(gainCost ? [{ code: INVENTORY_CODE, debit: gainCost }] : []),
          ...(gainCost ? [{ code: "4003", credit: gainCost }] : []),
        ],
      });
      return adj;
    });
    await logAudit(prisma, {
      userId: user.id,
      userName: user.name,
      branchId,
      action: "STOCK_ADJUST",
      entity: "StockAdjustment",
      entityId: adjustment.id,
      detail: { adjNo: adjustment.adjNo, reason: adjustment.reason, items: items.length, notes: adjustment.notes },
    });
    return ok({ adjustment });
  } catch (e) {
    return errorResponse(e);
  }
}
