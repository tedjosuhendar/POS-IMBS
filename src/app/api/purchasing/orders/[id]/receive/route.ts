import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { moveStock } from "@/lib/inventory";
import { postJournal, INVENTORY_CODE, AP_CODE } from "@/lib/accounting";
import { pickNo, roundRp, toNum } from "@/lib/money";
import { logAudit } from "@/lib/audit";

// Goods Receipt: stok masuk sesuai BOM/PO dan utang usaha terbentuk
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard("purchasing");
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const result = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: true } });
      assertBranch(user, po.branchId);
      if (po.status === "RECEIVED" || po.status === "CLOSED" || po.status === "CANCELLED") throw new Error("PO ini sudah selesai atau dibatalkan");
      const pending = po.items.filter((i) => i.qty - i.receivedQty > 0.0001);
      if (pending.length === 0) throw new Error("Semua item PO sudah diterima");

      let totalReceived = 0;
      const gr = await tx.goodsReceipt.create({
        data: {
          grNo: pickNo("GR"),
          poId: po.id,
          branchId: po.branchId,
          notes: str(body.notes) || null,
          receivedBy: user.id,
        },
      });
      for (const it of pending) {
        const qty = roundRp(it.qty - it.receivedQty);
        const unitCost = toNum(it.price);
        totalReceived += qty * unitCost;
        await tx.goodsReceiptItem.create({ data: { grId: gr.id, itemId: it.itemId, qty, unitCost } });
        await tx.purchaseOrderItem.update({ where: { id: it.id }, data: { receivedQty: it.qty } });
        await moveStock(tx, {
          itemId: it.itemId,
          branchId: po.branchId,
          qty,
          type: "PURCHASE_RECEIPT",
          refType: "GOODS_RECEIPT",
          refId: gr.id,
          note: `Penerimaan ${gr.grNo} (${po.poNo})`,
          unitCost,
          updateAverageCost: true,
          createdBy: user.id,
        });
      }
      totalReceived = roundRp(totalReceived);
      await postJournal(tx, {
        branchId: po.branchId,
        memo: `Penerimaan barang ${gr.grNo} (${po.poNo})`,
        refType: "GOODS_RECEIPT",
        refId: gr.id,
        createdBy: user.id,
        lines: [{ code: INVENTORY_CODE, debit: totalReceived }, { code: AP_CODE, credit: totalReceived }],
      });
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: "RECEIVED" } });
      return { gr, totalReceived, poNo: po.poNo, branchId: po.branchId };
    });
    await logAudit(prisma, {
      userId: user.id,
      userName: user.name,
      branchId: result.branchId,
      action: "GOODS_RECEIPT",
      entity: "GoodsReceipt",
      entityId: result.gr.id,
      detail: { grNo: result.gr.grNo, poNo: result.poNo, totalReceived: result.totalReceived },
    });
    return ok({ gr: result.gr, totalReceived: result.totalReceived });
  } catch (e) {
    return errorResponse(e);
  }
}
