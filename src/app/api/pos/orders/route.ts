import { prisma } from "@/lib/prisma";
import { createOrderCore } from "@/lib/orders";
import { assertBranch, errorResponse, fail, guard, ok, str } from "@/lib/api";
import { getGatewayConfig } from "@/lib/midtrans";
import { logAudit } from "@/lib/audit";
import { PAYMENT_METHODS, toNum } from "@/lib/money";

const METHOD_CODES = new Set(PAYMENT_METHODS.map((m) => m.code));

export async function POST(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const body = await req.json();
    const branchId = str(body.branchId) || user.branchId || "";
    if (!branchId) return fail("Cabang belum dipilih");
    assertBranch(user, branchId);

    const gatewayOn = getGatewayConfig().enabled;
    const rawPayments: { method: string; amount: number; reference?: string }[] = [];
    for (const p of Array.isArray(body.payments) ? body.payments : []) {
      const method = str(p?.method).toUpperCase();
      const amount = Number(p?.amount) || 0;
      if (!METHOD_CODES.has(method)) throw new Error(`Metode pembayaran ${method || "(kosong)"} tidak dikenal`);
      if (amount <= 0) continue;
      if (gatewayOn && (method === "QRIS" || method === "VA")) {
        throw new Error("QRIS dan virtual account diproses lewat payment gateway");
      }
      rawPayments.push({ method, amount, reference: str(p?.reference) || undefined });
    }

    const result = await prisma.$transaction(
      async (tx) => {
        // Shift selalu diambil dari shift OPEN di cabang ini agar tidak bisa dipalsukan dari klien.
        const shift =
          (await tx.shift.findFirst({ where: { branchId, userId: user.id, status: "OPEN" }, orderBy: { openedAt: "desc" } })) ||
          (await tx.shift.findFirst({ where: { branchId, status: "OPEN" }, orderBy: { openedAt: "desc" } }));
        if (!shift) throw new Error("Belum ada shift terbuka. Buka shift dulu sebelum mencatat transaksi.");
        return createOrderCore(tx, {
          branchId,
          userId: user.id,
          tableId: str(body.tableId) || null,
          shiftId: shift.id,
          customerId: str(body.customerId) || null,
          customerName: str(body.customerName) || null,
          channel: str(body.channel) || "DINE_IN",
          orderType: str(body.orderType) || undefined,
          guests: body.guests ? Number(body.guests) : null,
          notes: str(body.notes) || null,
          items: Array.isArray(body.items) ? body.items : [],
          promotionId: str(body.promotionId) || null,
          voucherCode: str(body.voucherCode) || null,
          manualDiscount: Number(body.manualDiscount) || 0,
          manualDiscountPercent: Number(body.manualDiscountPercent) || 0,
          payments: rawPayments,
          idempotencyKey: str(body.idempotencyKey) || null,
        });
      },
      { timeout: 20000 }
    );

    const manual = Number(body.manualDiscount) || 0;
    const manualPercent = Number(body.manualDiscountPercent) || 0;
    if (!result.duplicate && (manual > 0 || manualPercent > 0)) {
      await logAudit(prisma, {
        userId: user.id,
        userName: user.name,
        branchId,
        action: "MANUAL_DISCOUNT",
        entity: "Order",
        entityId: result.order.id,
        detail: {
          orderNo: result.order.orderNo,
          subtotal: toNum(result.order.subtotal),
          discountTotal: toNum(result.order.discountTotal),
          promotionName: result.order.promotionName,
          manualDiscount: manual,
          manualDiscountPercent: manualPercent,
        },
      });
    }
    return ok({ order: result.order, duplicate: result.duplicate });
  } catch (e) {
    return errorResponse(e);
  }
}
