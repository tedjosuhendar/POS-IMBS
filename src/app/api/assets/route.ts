import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal, BANK_CODE } from "@/lib/accounting";
import { roundRp } from "@/lib/money";

// Asset Data: aktivasi aset tetap baru
export async function POST(req: Request) {
  const { user, error } = await guard("assets");
  if (error) return error;
  try {
    const body = await req.json();
    const code = str(body.code).toUpperCase();
    const name = str(body.name);
    const branchId = str(body.branchId);
    const cost = roundRp(num(body.cost));
    const salvageValue = roundRp(num(body.salvageValue));
    const usefulLifeMonths = Math.floor(num(body.usefulLifeMonths));
    if (!code || !name || !branchId) throw new Error("Kode, nama, dan cabang wajib diisi");
    if (cost <= 0 || usefulLifeMonths <= 0) throw new Error("Harga perolehan dan umur manfaat harus lebih dari 0");
    if (salvageValue >= cost) throw new Error("Nilai sisa harus lebih kecil dari harga perolehan");

    const asset = await prisma.$transaction(async (tx) => {
      const created = await tx.fixedAsset.create({
        data: {
          code,
          name,
          branchId,
          category: str(body.category) || "Peralatan",
          purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : new Date(),
          cost,
          salvageValue,
          usefulLifeMonths,
          method: str(body.method) || "STRAIGHT_LINE",
        },
      });
      await postJournal(tx, {
        branchId,
        memo: `Perolehan aset tetap ${name} (${code})`,
        refType: "ASSET_ACQUISITION",
        refId: created.id,
        createdBy: user.id,
        lines: [{ code: "1200", debit: cost }, { code: BANK_CODE, credit: cost }],
      });
      return created;
    });
    return ok({ asset });
  } catch (e) {
    return errorResponse(e);
  }
}
