import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { moveStock } from "@/lib/inventory";
import { pickNo } from "@/lib/money";
import { logAudit } from "@/lib/audit";

// Goods Transfer Request → Goods Delivery (alur cepat: Simple Transfer)
export async function POST(req: Request) {
  const { user, error } = await guard("inventory");
  if (error) return error;
  try {
    const body = await req.json();
    const fromBranchId = str(body.fromBranchId);
    const toBranchId = str(body.toBranchId);
    if (!fromBranchId || !toBranchId) throw new Error("Cabang asal dan tujuan wajib dipilih");
    if (fromBranchId === toBranchId) throw new Error("Cabang asal dan tujuan tidak boleh sama");
    assertBranch(user, fromBranchId);
    const items = (Array.isArray(body.items) ? body.items : [])
      .map((i: { itemId?: string; qty?: number }) => ({ itemId: str(i.itemId), qty: num(i.qty) }))
      .filter((i: { itemId: string; qty: number }) => i.itemId && i.qty > 0);
    if (items.length === 0) throw new Error("Tambahkan minimal satu bahan");

    const transfer = await prisma.$transaction(async (tx) => {
      const trf = await tx.stockTransfer.create({
        data: {
          transferNo: pickNo("TRF"),
          fromBranchId,
          toBranchId,
          status: "DELIVERED",
          mode: str(body.mode) || "SIMPLE",
          notes: str(body.notes) || null,
          deliveredAt: new Date(),
          createdBy: user.id,
          items: { create: items.map((i: { itemId: string; qty: number }) => ({ itemId: i.itemId, qtyRequested: i.qty, qtyDelivered: i.qty })) },
        },
      });
      for (const i of items) {
        const bal = await tx.stockBalance.findUnique({ where: { itemId_branchId: { itemId: i.itemId, branchId: fromBranchId } } });
        if ((bal?.qty ?? 0) < i.qty) {
          const item = await tx.stockItem.findUniqueOrThrow({ where: { id: i.itemId } });
          throw new Error(`Stok ${item.name} tidak cukup (tersedia ${Math.max(0, bal?.qty ?? 0)} ${item.unit})`);
        }
        await moveStock(tx, { itemId: i.itemId, branchId: fromBranchId, qty: -i.qty, type: "TRANSFER_OUT", refType: "TRANSFER", refId: trf.id, note: `Kirim ${trf.transferNo}`, createdBy: user.id });
      }
      return trf;
    });
    await logAudit(prisma, {
      userId: user.id,
      userName: user.name,
      branchId: fromBranchId,
      action: "STOCK_TRANSFER",
      entity: "StockTransfer",
      entityId: transfer.id,
      detail: { transferNo: transfer.transferNo, fromBranchId, toBranchId, items: items.length },
    });
    return ok({ transfer });
  } catch (e) {
    return errorResponse(e);
  }
}
