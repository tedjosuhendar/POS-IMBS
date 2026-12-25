import { prisma } from "@/lib/prisma";
import { errorResponse, guard, ok, str } from "@/lib/api";
import { publicGatewayInfo } from "@/lib/midtrans";
import { toNum } from "@/lib/money";

/** Ringkasan rekonsiliasi pembayaran gateway per transaksi (untuk keuangan/admin). */
export async function GET(req: Request) {
  const { user, error } = await guard(["finance", "settings"]);
  if (error) return error;
  try {
    const url = new URL(req.url);
    const branchId = str(url.searchParams.get("branchId")) || null;
    const where = {
      provider: "MIDTRANS",
      ...(branchId ? { order: { branchId } } : {}),
    };
    const [rows, grouped] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        take: 100,
        include: { order: { select: { orderNo: true, branchId: true, paymentStatus: true, branch: { select: { name: true } } } } },
      }),
      prisma.payment.groupBy({ by: ["reconcileStatus"], where, _count: { _all: true } }),
    ]);

    const summary: Record<string, number> = { MISMATCH: 0, PENDING: 0, MATCHED: 0, OVERPAID: 0, EXPIRED: 0, FAILED: 0, REFUNDED: 0, PARTIAL_REFUND: 0, UNRECONCILED: 0 };
    for (const g of grouped) {
      const key = g.reconcileStatus || "UNRECONCILED";
      summary[key] = g._count._all;
    }

    return ok({
      gateway: publicGatewayInfo(),
      summary,
      payments: rows.map((p) => ({
        id: p.id,
        orderId: p.orderId,
        orderNo: p.order.orderNo,
        branchName: p.order.branch.name,
        orderPaymentStatus: p.order.paymentStatus,
        merchantOrderId: p.merchantOrderId,
        method: p.method,
        amount: toNum(p.amount),
        status: p.status,
        provider: p.provider,
        reconcileStatus: p.reconcileStatus,
        reconcileNote: p.reconcileNote,
        lastReconciledAt: p.lastReconciledAt ? p.lastReconciledAt.toISOString() : null,
        lastSyncedAt: p.lastSyncedAt ? p.lastSyncedAt.toISOString() : null,
        expiryTime: p.expiryTime ? p.expiryTime.toISOString() : null,
        createdAt: p.createdAt.toISOString(),
      })),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
