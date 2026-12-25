import { Prisma } from "@prisma/client";
import {
  postJournal,
  CASH_CODE,
  BANK_CODE,
  SALES_REVENUE_CODE,
  VAT_OUT_CODE,
  COGS_CODE,
  INVENTORY_CODE,
} from "./accounting";
import { roundRp, toNum } from "./money";

type Tx = Prisma.TransactionClient;

export function tierFor(points: number) {
  if (points >= 5000) return "PLATINUM";
  if (points >= 2000) return "GOLD";
  if (points >= 500) return "SILVER";
  return "BRONZE";
}

/**
 * Menandai pesanan lunas: jurnal penjualan + HPP, poin pelanggan, dan shift kasir.
 * Dipakai oleh pelunasan manual (kasir) dan pelunasan otomatis dari payment gateway.
 */
export async function finalizeOrderPaid(
  tx: Tx,
  opts: {
    order: {
      id: string;
      orderNo: string;
      branchId: string;
      total: number | Prisma.Decimal;
      tax: number | Prisma.Decimal;
      cogs: number | Prisma.Decimal;
      customerId: string | null;
      shiftId: string | null;
      userId: string | null;
      status: string;
    };
    /** Rincian pembayaran yang dihitung ke total tagihan (bukan uang kembalian). */
    applied: { method: string; amount: number }[];
    paidTotal: number;
    change: number;
    at: Date;
    userId: string | null;
  }
) {
  const { order } = opts;
  const orderTotal = toNum(order.total);
  const orderTax = toNum(order.tax);
  const orderCogs = toNum(order.cogs);
  let remaining = orderTotal;
  let cashApplied = 0;
  let nonCashApplied = 0;
  for (const p of opts.applied) {
    const amount = Math.min(remaining, p.amount);
    if (p.method === "CASH") cashApplied += amount;
    else nonCashApplied += amount;
    remaining = roundRp(remaining - amount);
  }
  if (remaining > 0.5) throw new Error("Pembayaran belum menutup total tagihan");
  cashApplied = roundRp(cashApplied);
  nonCashApplied = roundRp(nonCashApplied);
  const revenue = roundRp(orderTotal - orderTax);

  await postJournal(tx, {
    branchId: order.branchId,
    date: opts.at,
    memo: `Pelunasan ${order.orderNo}`,
    refType: "ORDER",
    refId: order.id,
    createdBy: opts.userId,
    lines: [
      ...(cashApplied ? [{ code: CASH_CODE, debit: cashApplied }] : []),
      ...(nonCashApplied ? [{ code: BANK_CODE, debit: nonCashApplied }] : []),
      ...(revenue ? [{ code: SALES_REVENUE_CODE, credit: revenue }] : []),
      ...(orderTax ? [{ code: VAT_OUT_CODE, credit: orderTax }] : []),
      ...(orderCogs ? [{ code: COGS_CODE, debit: orderCogs }] : []),
      ...(orderCogs ? [{ code: INVENTORY_CODE, credit: orderCogs }] : []),
    ],
  });

  if (order.customerId) {
    const customer = await tx.customer.findUnique({ where: { id: order.customerId } });
    if (customer) {
      const points = customer.points + Math.floor(orderTotal / 10000);
      await tx.customer.update({ where: { id: customer.id }, data: { points, tier: tierFor(points) } });
    }
  }

  let shiftId = order.shiftId;
  if (!shiftId) {
    const shift = await tx.shift.findFirst({
      where: { branchId: order.branchId, status: "OPEN" },
      orderBy: { openedAt: "desc" },
    });
    shiftId = shift?.id || null;
  }

  return tx.order.update({
    where: { id: order.id },
    data: {
      paymentStatus: "PAID",
      paidTotal: roundRp(opts.paidTotal),
      change: roundRp(opts.change),
      paidAt: opts.at,
      userId: order.userId || opts.userId,
      shiftId,
    },
    include: { items: true, payments: { where: { status: "SETTLED" }, orderBy: { createdAt: "asc" } }, table: true },
  });
}
