import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal, AP_CODE, CASH_CODE, BANK_CODE } from "@/lib/accounting";
import { pickNo, roundRp, toNum } from "@/lib/money";

// Purchase Payment / Release Payment
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard(["purchasing", "finance"]);
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    const method = str(body.method) || "TRANSFER";
    const result = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
      assertBranch(user, po.branchId);
      const remaining = roundRp(toNum(po.total) - toNum(po.paidAmount));
      if (remaining <= 0.01) throw new Error("PO ini sudah lunas");
      const amount = roundRp(Math.min(num(body.amount, remaining), remaining));
      if (amount <= 0) throw new Error("Jumlah pembayaran harus lebih dari 0");

      const payment = await tx.supplierPayment.create({
        data: { payNo: pickNo("SP"), poId: po.id, amount, method, note: str(body.note) || null, paidBy: user.id },
      });
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { paidAmount: { increment: amount } } });
      await tx.cashTransaction.create({
        data: { trxNo: pickNo("CSH"), branchId: po.branchId, type: "PAYMENT", category: "Pembelian", amount, method, refType: "PURCHASE_ORDER", refId: po.id, note: `Pembayaran ${po.poNo}`, createdBy: user.id },
      });
      await postJournal(tx, {
        branchId: po.branchId,
        memo: `Pembayaran utang ${po.poNo}`,
        refType: "SUPPLIER_PAYMENT",
        refId: payment.id,
        createdBy: user.id,
        lines: [{ code: AP_CODE, debit: amount }, { code: method === "CASH" ? CASH_CODE : BANK_CODE, credit: amount }],
      });
      return { payment };
    });
    return ok(result);
  } catch (e) {
    return errorResponse(e);
  }
}
