import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { runProduction } from "@/lib/inventory";
import { pickNo } from "@/lib/money";
import { logAudit } from "@/lib/audit";

// Production Order — konsumsi bahan sesuai BOM (bisa bertingkat) dan hasil masuk stok
export async function POST(req: Request) {
  const { user, error } = await guard("production");
  if (error) return error;
  try {
    const body = await req.json();
    const branchId = str(body.branchId) || user.branchId || "";
    const bomId = str(body.bomId);
    const qty = num(body.qty);
    if (!branchId || !bomId) throw new Error("Cabang dan resep/BOM wajib dipilih");
    assertBranch(user, branchId);
    if (qty <= 0) throw new Error("Jumlah produksi harus lebih dari 0");

    const result = await prisma.$transaction(async (tx) => {
      const bom = await tx.bom.findUniqueOrThrow({ where: { id: bomId }, include: { lines: true } });
      const order = await tx.productionOrder.create({
        data: { prodNo: pickNo("PRD"), branchId, bomId, qty, status: "PLANNED", notes: str(body.notes) || null, createdBy: user.id },
      });
      const res = await runProduction(tx, { branchId, bomId, qty, refId: order.id, createdBy: user.id });
      const updated = await tx.productionOrder.update({
        where: { id: order.id },
        data: { status: "DONE", materialCost: res.materialCost, completedAt: new Date() },
      });
      return { order: updated, bomName: bom.name, outputQty: res.outputQty };
    }, { timeout: 20000 });
    await logAudit(prisma, {
      userId: user.id,
      userName: user.name,
      branchId,
      action: "PRODUCTION_RUN",
      entity: "ProductionOrder",
      entityId: result.order.id,
      detail: { prodNo: result.order.prodNo, bomName: result.bomName, qty: result.order.qty, outputQty: result.outputQty, materialCost: result.order.materialCost },
    });
    return ok(result);
  } catch (e) {
    return errorResponse(e);
  }
}
