import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { moveStock } from "@/lib/inventory";
import { postJournal, B2B_REVENUE_CODE, COGS_CODE, INVENTORY_CODE, CASH_CODE, BANK_CODE } from "@/lib/accounting";
import { pickNo, roundRp } from "@/lib/money";

// Sales Material (B2B): penjualan bahan baku / barang setengah jadi ke mitra
export async function POST(req: Request) {
  const { user, error } = await guard("b2b");
  if (error) return error;
  try {
    const body = await req.json();
    const fromBranchId = str(body.fromBranchId) || user.branchId || "";
    const partnerName = str(body.partnerName);
    if (!fromBranchId || !partnerName) throw new Error("Cabang asal dan nama mitra wajib diisi");
    assertBranch(user, fromBranchId);
    const items = (Array.isArray(body.items) ? body.items : [])
      .map((i: { itemId?: string; qty?: number; price?: number }) => ({ itemId: str(i.itemId), qty: num(i.qty), price: num(i.price) }))
      .filter((i: { itemId: string; qty: number; price: number }) => i.itemId && i.qty > 0);
    if (items.length === 0) throw new Error("Tambahkan minimal satu bahan");
    const total = roundRp(items.reduce((s: number, i: { qty: number; price: number }) => s + i.qty * i.price, 0));

    const result = await prisma.$transaction(async (tx) => {
      const sale = await tx.materialSale.create({
        data: { saleNo: pickNo("B2B"), fromBranchId, partnerName, total, notes: str(body.notes) || null, createdBy: user.id },
      });
      let cogs = 0;
      for (const i of items) {
        const bal = await tx.stockBalance.findUnique({ where: { itemId_branchId: { itemId: i.itemId, branchId: fromBranchId } } });
        if ((bal?.qty ?? 0) < i.qty) {
          const item = await tx.stockItem.findUniqueOrThrow({ where: { id: i.itemId } });
          throw new Error(`Stok ${item.name} tidak cukup (tersedia ${Math.max(0, bal?.qty ?? 0)} ${item.unit})`);
        }
        const res = await moveStock(tx, {
          itemId: i.itemId,
          branchId: fromBranchId,
          qty: -i.qty,
          type: "B2B_SALE",
          refType: "MATERIAL_SALE",
          refId: sale.id,
          note: `Penjualan B2B ${sale.saleNo}`,
          createdBy: user.id,
        });
        cogs += res.cost;
        await tx.materialSaleItem.create({ data: { saleId: sale.id, itemId: i.itemId, qty: i.qty, price: i.price, unitCost: res.unitCost } });
      }
      cogs = roundRp(cogs);
      const updated = await tx.materialSale.update({ where: { id: sale.id }, data: { cogs }, include: { items: true } });
      const method = str(body.method) === "CASH" ? CASH_CODE : BANK_CODE;
      await postJournal(tx, {
        branchId: fromBranchId,
        memo: `Penjualan bahan B2B ${sale.saleNo} — ${partnerName}`,
        refType: "MATERIAL_SALE",
        refId: sale.id,
        createdBy: user.id,
        lines: [
          { code: method, debit: total },
          { code: B2B_REVENUE_CODE, credit: total },
          ...(cogs ? [{ code: COGS_CODE, debit: cogs }] : []),
          ...(cogs ? [{ code: INVENTORY_CODE, credit: cogs }] : []),
        ],
      });
      return updated;
    });
    return ok({ sale: result });
  } catch (e) {
    return errorResponse(e);
  }
}
