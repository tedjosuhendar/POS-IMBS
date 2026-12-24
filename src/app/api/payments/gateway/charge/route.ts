import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { paymentView, startGatewayCharge } from "@/lib/gateway";
import { publicGatewayInfo } from "@/lib/midtrans";

// Membuat pembayaran QRIS / virtual account di Midtrans untuk pesanan yang belum dibayar.
export async function POST(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const body = await req.json();
    const orderId = str(body.orderId);
    const method = str(body.method).toUpperCase();
    if (!orderId) throw new Error("Pesanan wajib dipilih");
    if (method !== "QRIS" && method !== "VA") throw new Error("Metode gateway harus QRIS atau VA");

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new Error("Pesanan tidak ditemukan");
    assertBranch(user, order.branchId);

    const result = await startGatewayCharge({ orderId, method, bank: str(body.bank) || undefined });
    return ok({
      payment: paymentView(result.payment, result.order.orderNo),
      reused: result.reused,
      gateway: publicGatewayInfo(),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
