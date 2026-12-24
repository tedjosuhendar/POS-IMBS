import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";

export async function PATCH(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const body = await req.json();
    const id = str(body.id);
    const table = await prisma.diningTable.findUnique({ where: { id } });
    if (!table) throw new Error("Meja tidak ditemukan");
    assertBranch(user, table.branchId);
    const data: { status?: string; groupCode?: string | null } = {};
    if (typeof body.status === "string") {
      if (!["AVAILABLE", "OCCUPIED", "RESERVED"].includes(body.status)) throw new Error("Status meja tidak valid");
      data.status = body.status;
    }
    if (body.groupCode !== undefined) data.groupCode = str(body.groupCode) || null;
    const updated = await prisma.diningTable.update({ where: { id }, data });
    return ok({ table: updated });
  } catch (e) {
    return errorResponse(e);
  }
}

// Gabung meja (link table): semua meja di cabang yang sama diberi groupCode yang sama.
export async function POST(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const body = await req.json();
    const rawIds: unknown[] = Array.isArray(body.tableIds) ? body.tableIds : [];
    const ids: string[] = [...new Set(rawIds.map((x) => str(x)).filter(Boolean))];
    if (ids.length < 2) throw new Error("Pilih minimal dua meja untuk digabung");
    const tables = await prisma.diningTable.findMany({ where: { id: { in: ids } } });
    if (tables.length !== ids.length) throw new Error("Sebagian meja tidak ditemukan");
    const branchIds = new Set(tables.map((t) => t.branchId));
    if (branchIds.size !== 1) throw new Error("Meja yang digabung harus dari cabang yang sama");
    assertBranch(user, tables[0].branchId);
    const groupCode = str(body.groupCode) || `G-${Date.now().toString(36).toUpperCase().slice(-5)}`;
    await prisma.diningTable.updateMany({ where: { id: { in: ids } }, data: { groupCode } });
    return ok({ groupCode });
  } catch (e) {
    return errorResponse(e);
  }
}
