import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal, CASH_CODE, BANK_CODE, OPEX_CODE } from "@/lib/accounting";
import { pickNo, roundRp } from "@/lib/money";

// Cash Received / Cash Payment
export async function POST(req: Request) {
  const { user, error } = await guard("finance");
  if (error) return error;
  try {
    const body = await req.json();
    const branchId = str(body.branchId) || user.branchId || "";
    const type = str(body.type) === "RECEIVE" ? "RECEIVE" : "PAYMENT";
    const category = str(body.category) || (type === "RECEIVE" ? "Pendapatan lain" : "Operasional");
    const method = str(body.method) === "CASH" ? "CASH" : "TRANSFER";
    const amount = roundRp(num(body.amount));
    if (!branchId) throw new Error("Cabang wajib dipilih");
    if (amount <= 0) throw new Error("Jumlah harus lebih dari 0");

    const trx = await prisma.$transaction(async (tx) => {
      const created = await tx.cashTransaction.create({
        data: { trxNo: pickNo("CSH"), branchId, type, category, amount, method, note: str(body.note) || null, createdBy: user.id },
      });
      const cashAcc = method === "CASH" ? CASH_CODE : BANK_CODE;
      await postJournal(tx, {
        branchId,
        memo: `${type === "RECEIVE" ? "Penerimaan" : "Pembayaran"} ${category} ${created.trxNo}`,
        refType: "CASH_TRANSACTION",
        refId: created.id,
        createdBy: user.id,
        lines:
          type === "RECEIVE"
            ? [{ code: cashAcc, debit: amount }, { code: "4003", credit: amount }]
            : [{ code: OPEX_CODE, debit: amount }, { code: cashAcc, credit: amount }],
      });
      return created;
    });
    return ok({ transaction: trx });
  } catch (e) {
    return errorResponse(e);
  }
}
