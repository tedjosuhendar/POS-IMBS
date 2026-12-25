import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { cancelProviderAttempts } from "@/lib/gateway";
import { resolveManagerApproval } from "@/lib/approval";
import { voidUnpaidOrder } from "@/lib/void-order";

/**
 * Void tagihan belum bayar: wajib alasan + persetujuan manajer (token sekali pakai atau PIN).
 * Stok bahan (termasuk isi paket) dikembalikan, meja dilepas, dan percobaan QRIS/VA dibatalkan.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard(["pos", "kds"]);
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    const reason = str(body.reason);
    const pin = str(body.managerPin);
    const approvalToken = str(body.approvalToken);
    if (!reason) throw new Error("Alasan pembatalan wajib diisi");
    if (!approvalToken && !/^\d{4}$/.test(pin)) throw new Error("PIN manajer wajib diisi (4 digit) atau minta persetujuan manajer");

    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) throw new Error("Pesanan tidak ditemukan");
    assertBranch(user, order.branchId);
    // Cek status sebelum memakai token agar persetujuan tidak hangus sia-sia.
    if (order.paymentStatus === "PAID") throw new Error("Pesanan yang sudah dibayar tidak bisa dibatalkan; gunakan refund");
    if (order.paymentStatus === "REFUNDED") throw new Error("Pesanan sudah di-refund");
    if (order.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");
    if (order.status === "COMPLETED") throw new Error("Pesanan selesai tidak bisa dibatalkan");

    const result = await prisma.$transaction(
      async (tx) => {
        const approver = await resolveManagerApproval(tx, {
          req,
          actor: { id: user.id, name: user.name },
          pin,
          token: approvalToken || undefined,
          purpose: "VOID",
          entityId: order.id,
          branchId: order.branchId,
        });
        return voidUnpaidOrder(tx, {
          orderId: id,
          reason,
          actor: { id: user.id, name: user.name, approverId: approver.id, approverName: approver.name },
        });
      },
      { timeout: 20000 }
    );

    void cancelProviderAttempts(result.cancelledIds);
    return ok({ order: result.order, restockCost: result.restockCost });
  } catch (e) {
    return errorResponse(e);
  }
}
