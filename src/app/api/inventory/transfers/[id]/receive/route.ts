import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok } from "@/lib/api";
import { moveStock } from "@/lib/inventory";

// Goods Receipt transfer: barang diterima di cabang tujuan
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard("inventory");
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const transfer = await prisma.$transaction(async (tx) => {
      const trf = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: { items: true } });
      assertBranch(user, trf.toBranchId);
      if (trf.status !== "DELIVERED") throw new Error("Transfer tidak dalam status DIKIRIM");
      for (const it of trf.items) {
        await moveStock(tx, {
          itemId: it.itemId,
          branchId: trf.toBranchId,
          qty: it.qtyDelivered,
          type: "TRANSFER_IN",
          refType: "TRANSFER",
          refId: trf.id,
          note: `Terima ${trf.transferNo}`,
          createdBy: user.id,
        });
        await tx.stockTransferItem.update({ where: { id: it.id }, data: { qtyReceived: it.qtyDelivered } });
      }
      return tx.stockTransfer.update({ where: { id }, data: { status: "RECEIVED", receivedAt: new Date() } });
    });
    return ok({ transfer });
  } catch (e) {
    return errorResponse(e);
  }
}
