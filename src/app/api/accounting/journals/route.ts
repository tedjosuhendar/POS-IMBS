import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal } from "@/lib/accounting";
import { roundRp } from "@/lib/money";

// General Journal / Memorial Journal
export async function POST(req: Request) {
  const { user, error } = await guard("accounting");
  if (error) return error;
  try {
    const body = await req.json();
    const branchId = str(body.branchId);
    const memo = str(body.memo);
    if (!branchId || !memo) throw new Error("Cabang dan memo wajib diisi");
    const lines = (Array.isArray(body.lines) ? body.lines : [])
      .map((l: { code?: string; debit?: number; credit?: number; memo?: string }) => ({
        code: str(l.code),
        debit: roundRp(num(l.debit)),
        credit: roundRp(num(l.credit)),
        memo: str(l.memo) || undefined,
      }))
      .filter((l: { code: string; debit: number; credit: number }) => l.code && (l.debit > 0 || l.credit > 0));
    if (lines.length < 2) throw new Error("Minimal dua baris jurnal");
    const entry = await prisma.$transaction((tx) =>
      postJournal(tx, {
        branchId,
        memo,
        type: "MANUAL",
        date: body.date ? new Date(body.date) : new Date(),
        createdBy: user.id,
        lines,
      })
    );
    return ok({ entry });
  } catch (e) {
    return errorResponse(e);
  }
}
