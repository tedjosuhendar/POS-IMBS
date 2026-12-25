import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { finalizeOrderPaid } from "@/lib/payments";
import { getGatewayConfig } from "@/lib/midtrans";
import { cancelProviderAttempts, markPendingCancelled } from "@/lib/gateway";
import { PAYMENT_METHODS, roundRp, toNum } from "@/lib/money";

const MANUAL_METHODS = new Set(PAYMENT_METHODS.map((m) => m.code));

// Melunasi pesanan yang belum dibayar dengan pembayaran manual/simulasi (tunai, EDC, QRIS/VA simulasi).
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    const rawPayments = (Array.isArray(body.payments) ? body.payments : [])
      .map((p: { method?: string; amount?: number; reference?: string }) => ({
        method: str(p.method).toUpperCase() || "CASH",
        amount: roundRp(num(p.amount)),
        reference: str(p.reference) || null,
      }))
      .filter((p: { amount: number }) => p.amount > 0);
    if (rawPayments.length === 0) throw new Error("Tambahkan minimal satu pembayaran");

    const gatewayOn = getGatewayConfig().enabled;
    for (const p of rawPayments) {
      if (!MANUAL_METHODS.has(p.method)) throw new Error(`Metode pembayaran ${p.method} tidak dikenal`);
      if (gatewayOn && (p.method === "QRIS" || p.method === "VA")) {
        throw new Error("QRIS dan virtual account diproses lewat payment gateway");
      }
    }

    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) throw new Error("Pesanan tidak ditemukan");
    assertBranch(user, existing.branchId);

    let cancelledIds: string[] = [];
    const order = await prisma.$transaction(
      async (tx) => {
        const found = await tx.order.findUnique({ where: { id }, include: { items: true } });
        if (!found) throw new Error("Pesanan tidak ditemukan");
        if (found.paymentStatus === "PAID") throw new Error("Pesanan sudah dibayar");
        if (found.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");

        const orderTotal = toNum(found.total);
        const paidTotal = roundRp(rawPayments.reduce((s: number, p: { amount: number }) => s + p.amount, 0));
        if (paidTotal + 0.5 < orderTotal) {
          throw new Error(`Pembayaran kurang Rp ${Math.round(orderTotal - paidTotal).toLocaleString("id-ID")}`);
        }
        const change = Math.max(0, roundRp(paidTotal - orderTotal));
        const now = new Date();

        // Pembayaran manual membatalkan percobaan QRIS/VA yang masih menunggu.
        cancelledIds = await markPendingCancelled(tx, found.id, now);

        await tx.payment.createMany({
          data: rawPayments.map((p: { method: string; amount: number; reference: string | null }) => ({
            orderId: found.id,
            method: p.method,
            amount: p.amount,
            reference: p.reference,
            paidAt: now,
          })),
        });

        return finalizeOrderPaid(tx, {
          order: found,
          applied: rawPayments,
          paidTotal,
          change,
          at: now,
          userId: user.id,
        });
      },
      { timeout: 20000 }
    );

    void cancelProviderAttempts(cancelledIds);
    return ok({ order });
  } catch (e) {
    return errorResponse(e);
  }
}
