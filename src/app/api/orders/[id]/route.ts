import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { can } from "@/lib/access";
import { cancelProviderAttempts, markPendingCancelled } from "@/lib/gateway";

const VALID_STATUS = ["PENDING", "PREPARING", "READY", "COMPLETED", "CANCELLED"];
const ACTIVE = ["PENDING", "PREPARING", "READY"];

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard(["pos", "kds"]);
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    let cancelledIds: string[] = [];

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id } });
      if (!order) throw new Error("Pesanan tidak ditemukan");
      assertBranch(user, order.branchId);

      const data: { status?: string; tableId?: string | null; userId?: string } = {};

      // Pindah meja (move table) hanya untuk peran POS.
      if (body.tableId !== undefined && body.tableId !== order.tableId) {
        if (!can(user.role, "pos")) throw new Error("Peran Anda tidak bisa memindahkan meja");
        const newTableId = str(body.tableId) || null;
        if (newTableId) {
          const table = await tx.diningTable.findUnique({ where: { id: newTableId } });
          if (!table || table.branchId !== order.branchId) throw new Error("Meja tujuan tidak ditemukan di cabang ini");
        }
        if (order.tableId) {
          const others = await tx.order.count({
            where: { tableId: order.tableId, id: { not: order.id }, status: { in: ACTIVE } },
          });
          if (others === 0) await tx.diningTable.update({ where: { id: order.tableId }, data: { status: "AVAILABLE" } });
        }
        data.tableId = newTableId;
        if (newTableId && order.status !== "COMPLETED" && order.status !== "CANCELLED") {
          await tx.diningTable.update({ where: { id: newTableId }, data: { status: "OCCUPIED" } });
        }
      }

      if (body.status !== undefined) {
        const status = str(body.status);
        if (!VALID_STATUS.includes(status)) throw new Error("Status pesanan tidak valid");
        if (order.status === "COMPLETED" && status !== "COMPLETED") throw new Error("Pesanan selesai tidak bisa dibuka lagi");
        if (status === "CANCELLED" && order.paymentStatus === "PAID") throw new Error("Pesanan yang sudah dibayar tidak bisa dibatalkan");
        data.status = status;
        if (status === "PREPARING") await tx.orderItem.updateMany({ where: { orderId: order.id, status: "PENDING" }, data: { status: "PREPARING" } });
        if (status === "READY") await tx.orderItem.updateMany({ where: { orderId: order.id }, data: { status: "READY" } });
        if (status === "COMPLETED" || status === "CANCELLED") {
          await tx.orderItem.updateMany({ where: { orderId: order.id }, data: { status: status === "COMPLETED" ? "SERVED" : "PENDING" } });
          const tableId = data.tableId !== undefined ? data.tableId : order.tableId;
          if (tableId) {
            const others = await tx.order.count({ where: { tableId, id: { not: order.id }, status: { in: ACTIVE } } });
            if (others === 0) await tx.diningTable.update({ where: { id: tableId }, data: { status: "AVAILABLE" } });
          }
        }
        if (status === "CANCELLED") {
          // Batalkan percobaan QRIS/VA yang belum dibayar agar tidak ada pembayaran nyasar.
          cancelledIds = await markPendingCancelled(tx, order.id);
        }
      }

      if (!order.userId) data.userId = user.id;
      return tx.order.update({ where: { id: order.id }, data, include: { items: true, payments: true, table: true } });
    });

    void cancelProviderAttempts(cancelledIds);
    return ok({ order: result });
  } catch (e) {
    return errorResponse(e);
  }
}
