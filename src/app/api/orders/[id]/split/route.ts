import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { pickNo, roundRp } from "@/lib/money";

// Pisah tagihan (split bill): memindahkan sebagian item ke pesanan baru.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    const itemIds: string[] = Array.isArray(body.itemIds) ? body.itemIds.map(str).filter(Boolean) : [];
    if (itemIds.length === 0) throw new Error("Pilih item yang akan dipisah");

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id }, include: { items: true } });
      if (!order) throw new Error("Pesanan tidak ditemukan");
      assertBranch(user, order.branchId);
      if (order.paymentStatus === "PAID") throw new Error("Tagihan yang sudah dibayar tidak bisa dipisah");
      if (order.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");

      const moving = order.items.filter((i) => itemIds.includes(i.id));
      if (moving.length === 0) throw new Error("Item tidak ditemukan di pesanan ini");
      const remaining = order.items.filter((i) => !itemIds.includes(i.id));
      if (remaining.length === 0) throw new Error("Sisakan minimal satu item di tagihan asal");

      const branch = await tx.branch.findUniqueOrThrow({ where: { id: order.branchId } });
      const calc = (subtotal: number, discount: number) => {
        const d = roundRp(Math.min(subtotal, Math.max(0, discount)));
        const net = roundRp(subtotal - d);
        const service = order.orderType === "DINE_IN" ? roundRp((net * branch.serviceRate) / 100) : 0;
        const tax = roundRp((net + service) * (branch.taxRate / 100));
        const total = Math.round(net + service + tax);
        return { discountTotal: d, serviceCharge: service, tax, total, rounding: roundRp(total - (net + service + tax)) };
      };

      // Alokasikan diskon tingkat pesanan dan HPP secara proporsional terhadap nilai bersih tiap bagian.
      const sumLine = (items: typeof order.items) => roundRp(items.reduce((s, i) => s + i.lineTotal, 0));
      const sumGross = (items: typeof order.items) => roundRp(items.reduce((s, i) => s + i.unitPrice * i.qty, 0));
      const sumLineDiscount = (items: typeof order.items) => roundRp(items.reduce((s, i) => s + i.lineDiscount, 0));
      const totalNet = sumLine(order.items);
      const movedNet = sumLine(moving);
      const ratio = totalNet > 0 ? Math.min(1, movedNet / totalNet) : 0;
      const orderLevelDiscount = roundRp(Math.max(0, order.discountTotal - sumLineDiscount(order.items)));

      const movedSubtotal = sumGross(moving);
      const movedDiscount = roundRp(sumLineDiscount(moving) + orderLevelDiscount * ratio);
      const movedCalc = calc(movedSubtotal, movedDiscount);
      const movedCogs = roundRp(order.cogs * ratio);

      const newOrder = await tx.order.create({
        data: {
          orderNo: pickNo("INV"),
          branchId: order.branchId,
          tableId: order.tableId,
          shiftId: order.shiftId,
          userId: order.userId || user.id,
          customerId: order.customerId,
          customerName: order.customerName,
          parentOrderId: order.id,
          channel: order.channel,
          orderType: order.orderType,
          status: "PENDING",
          paymentStatus: "UNPAID",
          notes: `Pisah tagihan dari ${order.orderNo}`,
          subtotal: movedSubtotal,
          discountTotal: movedCalc.discountTotal,
          serviceCharge: movedCalc.serviceCharge,
          tax: movedCalc.tax,
          rounding: movedCalc.rounding,
          total: movedCalc.total,
          cogs: movedCogs,
        },
      });
      await tx.orderItem.updateMany({ where: { id: { in: moving.map((i) => i.id) } }, data: { orderId: newOrder.id } });

      const remainSubtotal = roundRp(sumGross(order.items) - movedSubtotal);
      const remainDiscount = roundRp(order.discountTotal - movedCalc.discountTotal);
      const remainCalc = calc(remainSubtotal, remainDiscount);
      const updatedOriginal = await tx.order.update({
        where: { id: order.id },
        data: {
          subtotal: remainSubtotal,
          discountTotal: remainCalc.discountTotal,
          serviceCharge: remainCalc.serviceCharge,
          tax: remainCalc.tax,
          rounding: remainCalc.rounding,
          total: remainCalc.total,
          cogs: roundRp(order.cogs - movedCogs),
        },
      });
      const created = await tx.order.findUniqueOrThrow({ where: { id: newOrder.id }, include: { items: true } });
      return { original: updatedOriginal, created };
    });

    return ok(result);
  } catch (e) {
    return errorResponse(e);
  }
}
