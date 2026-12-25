import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal, CASH_CODE, OPEX_CODE } from "@/lib/accounting";
import { roundRp, toNum } from "@/lib/money";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const body = await req.json();
    const action = str(body.action);
    const branchId = str(body.branchId) || user.branchId || "";
    if (!branchId) throw new Error("Cabang wajib dipilih");
    assertBranch(user, branchId);

    if (action === "open") {
      const openingCash = roundRp(num(body.openingCash));
      if (openingCash < 0) throw new Error("Kas awal tidak boleh negatif");
      const existing = await prisma.shift.findFirst({ where: { branchId, userId: user.id, status: "OPEN" } });
      if (existing) throw new Error("Shift Anda di cabang ini masih terbuka");
      const shift = await prisma.shift.create({
        data: { branchId, userId: user.id, openingCash, status: "OPEN", notes: str(body.notes) || null },
      });
      return ok({ shift });
    }

    if (action === "close") {
      const shift = await prisma.shift.findFirst({
        where: { branchId, userId: user.id, status: "OPEN" },
        orderBy: { openedAt: "desc" },
      });
      if (!shift) throw new Error("Tidak ada shift terbuka untuk Anda");

      const result = await prisma.$transaction(async (tx) => {
        const orders = await tx.order.findMany({
          where: { shiftId: shift.id, paymentStatus: "PAID" },
          include: { payments: true },
        });
        let cashSales = 0;
        for (const o of orders) {
          let remaining = toNum(o.total);
          for (const p of o.payments) {
            const applied = Math.min(remaining, toNum(p.amount));
            if (p.method === "CASH") cashSales += applied;
            remaining -= applied;
          }
        }
        cashSales = roundRp(cashSales);
        const expectedCash = roundRp(toNum(shift.openingCash) + cashSales);
        const closingCash = roundRp(num(body.closingCash));
        if (closingCash < 0) throw new Error("Kas dihitung tidak boleh negatif");
        const difference = roundRp(closingCash - expectedCash);
        const closed = await tx.shift.update({
          where: { id: shift.id },
          data: { status: "CLOSED", closedAt: new Date(), closingCash, expectedCash, difference, notes: str(body.notes) || shift.notes },
        });
        if (Math.abs(difference) >= 1) {
          await postJournal(tx, {
            branchId,
            memo: `Selisih setoran shift ${shift.id.slice(-6).toUpperCase()}`,
            refType: "SHIFT",
            refId: shift.id,
            createdBy: user.id,
            lines:
              difference < 0
                ? [{ code: OPEX_CODE, debit: Math.abs(difference) }, { code: CASH_CODE, credit: Math.abs(difference) }]
                : [{ code: CASH_CODE, debit: difference }, { code: "4003", credit: difference }],
          });
        }
        const cashOrders = orders.length;
        return { shift: closed, summary: { orders: cashOrders, cashSales, expectedCash, difference } };
      });
      await logAudit(prisma, {
        userId: user.id,
        userName: user.name,
        branchId,
        action: "SHIFT_CLOSE",
        entity: "Shift",
        entityId: result.shift.id,
        detail: result.summary,
      });
      return ok(result);
    }

    throw new Error("Aksi shift tidak dikenal");
  } catch (e) {
    return errorResponse(e);
  }
}
