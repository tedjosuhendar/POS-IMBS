import { prisma } from "@/lib/prisma";
import { errorResponse, fail, ok, requestOrigin, str } from "@/lib/api";
import { verifyPublicOrderToken } from "@/lib/auth";
import { finalizeOrderPaid } from "@/lib/payments";
import { getGatewayConfig, getGatewayInfoMethods } from "@/lib/midtrans";
import { paymentView, startGatewayCharge } from "@/lib/gateway";
import { clientIp, hit } from "@/lib/rate-limit";
import { toNum } from "@/lib/money";

// Pelunasan mandiri tamu (QR meja / kiosk) tanpa login staf; keaslian dicek lewat token pesanan.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    if (!hit(`public-pay:${clientIp(req)}`, 30, 60_000)) return fail("Terlalu banyak percobaan pembayaran. Coba lagi sebentar.", 429);
    const { id } = await ctx.params;
    const body = await req.json();
    const token = str(body.token);
    if (!verifyPublicOrderToken(id, token)) return fail("Token pesanan tidak valid", 401);

    const method = str(body.method).toUpperCase() || "QRIS";
    const bank = str(body.bank).toLowerCase();
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return fail("Pesanan tidak ditemukan", 404);
    if (order.paymentStatus === "PAID") throw new Error("Pesanan sudah dibayar");
    if (order.paymentStatus === "REFUNDED" || order.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");

    const cfg = getGatewayConfig();
    if (cfg.enabled) {
      if (!getGatewayInfoMethods(cfg).includes(method)) throw new Error("Metode pembayaran tidak didukung");
      const result = await startGatewayCharge({ orderId: order.id, method: method as "QRIS" | "VA" | "GOPAY" | "SHOPEEPAY", bank: bank || undefined, origin: requestOrigin(req) });
      return ok({ paid: false, payment: paymentView(result.payment, result.order.orderNo), gateway: { enabled: true, mode: cfg.mode, banks: cfg.banks } });
    }

    // Mode simulasi: langsung lunas (seperti gateway simulasi di kasir).
    if (!["QRIS", "VA", "GOPAY", "SHOPEEPAY"].includes(method)) throw new Error("Metode pembayaran tidak didukung");
    const paid = await prisma.$transaction(async (tx) => {
      const fresh = await tx.order.findUnique({ where: { id }, include: { items: true } });
      if (!fresh) throw new Error("Pesanan tidak ditemukan");
      if (fresh.paymentStatus === "PAID") return fresh;
      if (fresh.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");
      const now = new Date();
      await tx.payment.updateMany({ where: { orderId: fresh.id, status: "PENDING" }, data: { status: "CANCELLED", lastSyncedAt: now } });
      const total = toNum(fresh.total);
      await tx.payment.create({ data: { orderId: fresh.id, method, amount: total, status: "SETTLED", provider: "SIMULATE", reference: `PUB-${fresh.orderNo}`, paidAt: now } });
      return finalizeOrderPaid(tx, {
        order: fresh,
        applied: [{ method, amount: total }],
        paidTotal: total,
        change: 0,
        at: now,
        userId: null,
      });
    });
    return ok({ paid: true, gateway: { enabled: false, mode: "simulate", banks: [] } });
  } catch (e) {
    return errorResponse(e);
  }
}
