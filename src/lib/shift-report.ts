import { prisma } from "./prisma";
import { PAYMENT_METHODS, roundRp, toNum } from "./money";

const METHOD_LABEL = new Map(PAYMENT_METHODS.map((m) => [m.code, m.label]));

export type ShiftReport = {
  shiftId: string;
  title: "X" | "Z";
  branchId: string;
  branchName: string;
  userName: string;
  status: string;
  terminal: string | null;
  openedAt: string;
  closedAt: string | null;
  printedAt: string;
  openingCash: number;
  salesTotal: number;
  paidOrders: number;
  discounts: number;
  serviceCharge: number;
  tax: number;
  voids: number;
  voidTotal: number;
  refundsTotal: number;
  cashSales: number;
  cashRefunds: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  closingCash: number | null;
  difference: number | null;
  handoverFromName: string | null;
  payments: { method: string; label: string; amount: number; count: number }[];
  cashMoves: { id: string; kind: "IN" | "OUT"; category: string; amount: number; note: string | null; at: string }[];
};

/**
 * Rekap kas shift yang cocok dengan laci kasir:
 * kas awal + penjualan tunai - refund tunai + kas masuk - kas keluar (setoran/petty cash).
 * X report = shift masih terbuka (dihitung sampai sekarang), Z report = shift sudah ditutup.
 */
export async function buildShiftReport(opts: { branchId: string; shiftId: string; now?: Date }): Promise<ShiftReport> {
  const now = opts.now || new Date();
  const shift = await prisma.shift.findUnique({
    where: { id: opts.shiftId },
    include: { user: { select: { name: true } }, branch: { select: { name: true } } },
  });
  if (!shift || shift.branchId !== opts.branchId) throw new Error("Shift tidak ditemukan di cabang ini");

  const start = shift.openedAt;
  const end = shift.closedAt && shift.closedAt < now ? shift.closedAt : now;

  const [orders, refunds, cashTx, vOids, handoverFrom] = await Promise.all([
    prisma.order.findMany({
      where: { shiftId: shift.id, paymentStatus: { in: ["PAID", "REFUNDED"] } },
      include: { payments: { where: { status: "SETTLED" }, orderBy: { createdAt: "asc" } } },
    }),
    prisma.refund.findMany({ where: { branchId: opts.branchId, method: "CASH", createdAt: { gte: start, lte: end } } }),
    prisma.cashTransaction.findMany({ where: { branchId: opts.branchId, method: "CASH", createdAt: { gte: start, lte: end } }, orderBy: { createdAt: "asc" } }),
    prisma.order.findMany({
      where: { branchId: opts.branchId, voidedAt: { gte: start, lte: end } },
      select: { total: true },
    }),
    shift.handoverFromId
      ? prisma.shift.findUnique({ where: { id: shift.handoverFromId }, include: { user: { select: { name: true } } } })
      : Promise.resolve(null),
  ]);

  const paymentMap = new Map<string, { amount: number; count: number }>();
  let salesTotal = 0;
  let discounts = 0;
  let serviceCharge = 0;
  let tax = 0;
  let cashSales = 0;
  for (const o of orders) {
    const total = toNum(o.total);
    salesTotal += total;
    discounts += toNum(o.discountTotal);
    serviceCharge += toNum(o.serviceCharge);
    tax += toNum(o.tax);
    let remaining = total;
    for (const p of o.payments) {
      const applied = roundRp(Math.min(remaining, toNum(p.amount)));
      if (applied <= 0) continue;
      remaining = roundRp(remaining - applied);
      const cur = paymentMap.get(p.method) || { amount: 0, count: 0 };
      cur.amount = roundRp(cur.amount + applied);
      cur.count += 1;
      paymentMap.set(p.method, cur);
      if (p.method === "CASH") cashSales += applied;
    }
  }
  cashSales = roundRp(cashSales);

  const cashRefunds = roundRp(refunds.reduce((s, r) => s + toNum(r.amount), 0));
  let cashIn = 0;
  let cashOut = 0;
  const cashMoves: ShiftReport["cashMoves"] = [];
  for (const tx of cashTx) {
    const amount = toNum(tx.amount);
    const kind: "IN" | "OUT" = tx.type === "RECEIVE" || tx.type === "INTERCASH_IN" ? "IN" : "OUT";
    if (kind === "IN") cashIn += amount;
    else cashOut += amount;
    cashMoves.push({
      id: tx.id,
      kind,
      category: tx.category,
      amount: roundRp(amount),
      note: tx.note,
      at: tx.createdAt.toISOString(),
    });
  }
  cashIn = roundRp(cashIn);
  cashOut = roundRp(cashOut);

  const openingCash = roundRp(toNum(shift.openingCash));
  const expectedCash = roundRp(openingCash + cashSales - cashRefunds + cashIn - cashOut);
  const closingCash = shift.closingCash == null ? null : roundRp(toNum(shift.closingCash));

  const methodOrder = PAYMENT_METHODS.map((m) => m.code);
  const payments = [...paymentMap.entries()]
    .map(([method, v]) => ({ method, label: METHOD_LABEL.get(method) || method, amount: roundRp(v.amount), count: v.count }))
    .sort((a, b) => {
      const ai = methodOrder.indexOf(a.method);
      const bi = methodOrder.indexOf(b.method);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });

  return {
    shiftId: shift.id,
    title: shift.status === "OPEN" ? "X" : "Z",
    branchId: shift.branchId,
    branchName: shift.branch.name,
    userName: shift.user.name,
    status: shift.status,
    terminal: shift.terminal,
    openedAt: shift.openedAt.toISOString(),
    closedAt: shift.closedAt ? shift.closedAt.toISOString() : null,
    printedAt: now.toISOString(),
    openingCash,
    salesTotal: roundRp(salesTotal),
    paidOrders: orders.length,
    discounts: roundRp(discounts),
    serviceCharge: roundRp(serviceCharge),
    tax: roundRp(tax),
    voids: vOids.length,
    voidTotal: roundRp(vOids.reduce((s, o) => s + toNum(o.total), 0)),
    refundsTotal: cashRefunds,
    cashSales,
    cashRefunds,
    cashIn,
    cashOut,
    expectedCash,
    closingCash,
    difference: closingCash == null ? null : roundRp(closingCash - expectedCash),
    handoverFromName: handoverFrom?.user.name || null,
    payments,
    cashMoves,
  };
}
