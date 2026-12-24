import { prisma } from "@/lib/prisma";
import { errorResponse, fail, ok } from "@/lib/api";
import { verifyPublicOrderToken } from "@/lib/auth";
import { paymentView, syncGatewayPayment } from "@/lib/gateway";

// Cek status pelunasan mandiri (polling). Tidak membocorkan data pesanan tanpa token.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const url = new URL(req.url);
    const token = url.searchParams.get("token") || "";
    if (!verifyPublicOrderToken(id, token)) return fail("Token pesanan tidak valid", 401);

    const order = await prisma.order.findUnique({ where: { id }, include: { payments: { where: { status: "PENDING" }, orderBy: { createdAt: "desc" } } } });
    if (!order) return fail("Pesanan tidak ditemukan", 404);

    let payment = null;
    const pending = order.payments[0];
    if (order.paymentStatus !== "PAID" && pending) {
      try {
        const synced = await syncGatewayPayment(pending.id);
        payment = synced.payment;
      } catch {
        payment = pending;
      }
    }
    return ok({
      paid: order.paymentStatus === "PAID",
      paymentStatus: order.paymentStatus,
      orderNo: order.orderNo,
      total: order.total,
      payment: payment ? paymentView(payment, order.orderNo) : null,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
