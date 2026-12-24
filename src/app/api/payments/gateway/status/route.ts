import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, fail, guard } from "@/lib/api";
import { paymentView, syncGatewayPayment } from "@/lib/gateway";

// Cek status pembayaran gateway: polling ke Midtrans bila masih pending, lalu kembalikan status lokal.
export async function GET(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!id) return fail("ID pembayaran wajib diisi");
    const found = await prisma.payment.findUnique({ where: { id }, include: { order: true } });
    if (!found) return fail("Pembayaran tidak ditemukan", 404);
    assertBranch(user, found.order.branchId);

    const synced = await syncGatewayPayment(id);
    const fresh = await prisma.payment.findUniqueOrThrow({ where: { id }, include: { order: true } });
    const order = await prisma.order.findUnique({
      where: { id: synced.order.id },
      include: { items: true, payments: { where: { status: "SETTLED" }, orderBy: { createdAt: "asc" } }, table: true },
    });

    return Response.json({
      payment: paymentView(fresh, fresh.order.orderNo),
      paid: fresh.order.paymentStatus === "PAID",
      order: order && order.paymentStatus === "PAID" ? order : null,
      syncError: synced.syncError,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
