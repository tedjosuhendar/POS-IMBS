import { Prisma } from "@prisma/client";
import { restockOrderItem } from "./inventory";
import { markPendingCancelled } from "./gateway";
import { logAudit } from "./audit";
import { packageOptionIds } from "./item-options";
import { roundRp, toNum } from "./money";

type Tx = Prisma.TransactionClient;

export type VoidActor = {
  id: string | null;
  name: string | null;
  /** "AUTO_EXPIRE" untuk pembatalan otomatis; null untuk aksi kasir. */
  approverId: string | null;
  approverName: string | null;
  auto?: boolean;
};

/**
 * Membatalkan tagihan yang belum dibayar: mengembalikan stok (termasuk isi paket),
 * melepas meja, membatalkan percobaan pembayaran pending, dan mencatat audit.
 * Mengembalikan merchantOrderId gateway yang perlu dibatalkan setelah transaksi DB.
 */
export async function voidUnpaidOrder(
  tx: Tx,
  input: { orderId: string; reason: string; actor: VoidActor; now?: Date }
) {
  const now = input.now || new Date();
  const order = await tx.order.findUnique({ where: { id: input.orderId }, include: { items: true } });
  if (!order) throw new Error("Pesanan tidak ditemukan");
  if (order.paymentStatus === "PAID") throw new Error("Pesanan yang sudah dibayar tidak bisa dibatalkan; gunakan refund");
  if (order.paymentStatus === "REFUNDED") throw new Error("Pesanan sudah di-refund");
  if (order.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");
  if (order.status === "COMPLETED") throw new Error("Pesanan selesai tidak bisa dibatalkan");

  let restockCost = 0;
  for (const item of order.items) {
    if (!item.menuItemId || item.isFree) continue;
    restockCost += await restockOrderItem(
      tx,
      order.branchId,
      { menuItemId: item.menuItemId, qty: item.qty, packageOptionIds: packageOptionIds(item.packageOptions) },
      { refId: order.id, createdBy: input.actor.id, refType: "VOID", note: `Stok kembali dari pembatalan ${order.orderNo}` }
    );
  }
  restockCost = roundRp(restockCost);

  const cancelledIds = await markPendingCancelled(tx, order.id, now);

  await tx.orderItem.updateMany({ where: { orderId: order.id }, data: { status: "CANCELLED" } });
  const updated = await tx.order.update({
    where: { id: order.id },
    data: {
      status: "CANCELLED",
      voidReason: input.reason,
      voidedAt: now,
      voidedBy: input.actor.id,
      expireAt: null,
    },
    include: { items: true, payments: true, table: true },
  });

  if (order.tableId) {
    const others = await tx.order.count({
      where: { tableId: order.tableId, id: { not: order.id }, status: { in: ["PENDING", "PREPARING", "READY"] } },
    });
    if (others === 0) await tx.diningTable.update({ where: { id: order.tableId }, data: { status: "AVAILABLE" } });
  }

  await logAudit(tx, {
    userId: input.actor.approverId || input.actor.id,
    userName: input.actor.approverName || input.actor.name,
    branchId: order.branchId,
    action: input.actor.auto ? "ORDER_AUTO_VOID" : "ORDER_VOID",
    entity: "Order",
    entityId: order.id,
    detail: {
      orderNo: order.orderNo,
      reason: input.reason,
      total: toNum(order.total),
      restockCost,
      approvedBy: input.actor.approverName,
      actor: input.actor.name,
      auto: !!input.actor.auto,
    },
  });

  return { order: updated, cancelledIds, restockCost };
}
