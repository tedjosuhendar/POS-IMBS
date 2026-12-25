import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { pickNo, roundRp, toNum } from "@/lib/money";

// Purchase Order (PO) — memotong sisa anggaran saat dokumen dibuat
export async function POST(req: Request) {
  const { user, error } = await guard("purchasing");
  if (error) return error;
  try {
    const body = await req.json();
    const branchId = str(body.branchId) || user.branchId || "";
    const supplierId = str(body.supplierId);
    if (!branchId || !supplierId) throw new Error("Cabang dan supplier wajib dipilih");
    assertBranch(user, branchId);
    const items = (Array.isArray(body.items) ? body.items : [])
      .map((i: { itemId?: string; qty?: number; price?: number }) => ({ itemId: str(i.itemId), qty: num(i.qty), price: num(i.price) }))
      .filter((i: { itemId: string; qty: number; price: number }) => i.itemId && i.qty > 0 && i.price >= 0);
    if (items.length === 0) throw new Error("Tambahkan minimal satu item pembelian");
    const total = roundRp(items.reduce((s: number, i: { qty: number; price: number }) => s + i.qty * i.price, 0));

    const po = await prisma.$transaction(async (tx) => {
      const budgetId = str(body.budgetId) || null;
      if (budgetId) {
        const budget = await tx.budget.findUniqueOrThrow({ where: { id: budgetId } });
        const remaining = roundRp(toNum(budget.amount) - toNum(budget.usedAmount));
        if (total > remaining + 0.01) {
          throw new Error(`Sisa anggaran ${budget.name} tidak cukup (sisa Rp ${Math.round(remaining).toLocaleString("id-ID")})`);
        }
        await tx.budget.update({ where: { id: budget.id }, data: { usedAmount: { increment: total } } });
      }
      return tx.purchaseOrder.create({
        data: {
          poNo: pickNo("PO"),
          branchId,
          supplierId,
          budgetId,
          status: "ORDERED",
          total,
          notes: str(body.notes) || null,
          expectedAt: body.expectedAt ? new Date(body.expectedAt) : null,
          createdBy: user.id,
          items: { create: items.map((i: { itemId: string; qty: number; price: number }) => ({ itemId: i.itemId, qty: i.qty, price: i.price })) },
        },
        include: { items: true },
      });
    });
    return ok({ po });
  } catch (e) {
    return errorResponse(e);
  }
}
