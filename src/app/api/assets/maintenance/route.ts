import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal, BANK_CODE, CASH_CODE } from "@/lib/accounting";
import { roundRp } from "@/lib/money";

// Asset Maintenance
export async function POST(req: Request) {
  const { user, error } = await guard("assets");
  if (error) return error;
  try {
    const body = await req.json();
    const assetId = str(body.assetId);
    const description = str(body.description);
    const cost = roundRp(num(body.cost));
    if (!assetId || !description) throw new Error("Aset dan deskripsi pekerjaan wajib diisi");
    const record = await prisma.$transaction(async (tx) => {
      const asset = await tx.fixedAsset.findUniqueOrThrow({ where: { id: assetId } });
      const created = await tx.assetMaintenance.create({
        data: { assetId, description, cost, date: body.date ? new Date(body.date) : new Date() },
      });
      if (cost > 0) {
        await postJournal(tx, {
          branchId: asset.branchId,
          memo: `Pemeliharaan ${asset.name}: ${description}`,
          refType: "ASSET_MAINTENANCE",
          refId: created.id,
          createdBy: user.id,
          lines: [{ code: "6103", debit: cost }, { code: str(body.method) === "CASH" ? CASH_CODE : BANK_CODE, credit: cost }],
        });
      }
      return created;
    });
    return ok({ maintenance: record });
  } catch (e) {
    return errorResponse(e);
  }
}
