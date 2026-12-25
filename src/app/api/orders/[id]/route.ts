import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { can } from "@/lib/access";
import { cancelProviderAttempts } from "@/lib/gateway";
import { resolveManagerApproval } from "@/lib/approval";
import { voidUnpaidOrder } from "@/lib/void-order";

const VALID_STATUS = ["PENDING", "PREPARING", "READY", "COMPLETED", "CANCELLED"];
const ACTIVE = ["PENDING", "PREPARING", "READY"];

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard(["pos", "kds"]);
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    let cancelledIds: string[] = [];

    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) throw new Error("Pesanan tidak ditemukan");
    assertBranch(user, existing.branchId);

    // Pembatalan (void) wajib alasan dan PIN manajer; gunakan endpoint /void untuk alur lengkap.
    if (body.status !== undefined && str(body.status) === "CANCELLED") {
      const reason = str(body.reason);
      const pin = str(body.managerPin);
      const approvalToken = str(body.approvalToken);
      if (!reason) throw new Error("Alasan pembatalan wajib diisi");
      if (!approvalToken && !/^\d{4}$/.test(pin)) throw new Error("PIN manajer wajib diisi (4 digit) atau minta persetujuan manajer");
      if (existing.paymentStatus === "PAID") throw new Error("Pesanan yang sudah dibayar tidak bisa dibatalkan; gunakan refund");
      if (existing.paymentStatus === "REFUNDED") throw new Error("Pesanan sudah di-refund");
      if (existing.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");
      if (existing.status === "COMPLETED") throw new Error("Pesanan selesai tidak bisa dibatalkan");
      const res = await prisma.$transaction(
        async (tx) => {
          const approver = await resolveManagerApproval(tx, {
            req,
            actor: { id: user.id, name: user.name },
            pin,
            token: approvalToken || undefined,
            purpose: "VOID",
            entityId: existing.id,
            branchId: existing.branchId,
          });
          return voidUnpaidOrder(tx, {
            orderId: id,
            reason,
            actor: { id: user.id, name: user.name, approverId: approver.id, approverName: approver.name },
          });
        },
        { timeout: 20000 }
      );
      void cancelProviderAttempts(res.cancelledIds);
      return ok({ order: res.order, voided: true });
    }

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
