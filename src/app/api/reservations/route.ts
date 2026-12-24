import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";

export async function POST(req: Request) {
  const { user, error } = await guard("reservations");
  if (error) return error;
  try {
    const body = await req.json();
    const branchId = str(body.branchId) || user.branchId || "";
    const customerName = str(body.customerName);
    const phone = str(body.phone);
    const dateTime = new Date(body.dateTime);
    if (!branchId || !customerName || !phone) throw new Error("Cabang, nama, dan nomor telepon wajib diisi");
    assertBranch(user, branchId);
    if (Number.isNaN(dateTime.getTime())) throw new Error("Tanggal reservasi tidak valid");
    const pax = Math.max(1, Math.floor(num(body.pax, 2)));
    const tableId = str(body.tableId) || null;
    const reservation = await prisma.$transaction(async (tx) => {
      if (tableId) {
        const table = await tx.diningTable.findUnique({ where: { id: tableId } });
        if (!table || table.branchId !== branchId) throw new Error("Meja tidak ditemukan di cabang ini");
        await tx.diningTable.update({ where: { id: tableId }, data: { status: "RESERVED" } });
      }
      return tx.reservation.create({
        data: { branchId, tableId, customerName, phone, pax, dateTime, notes: str(body.notes) || null, userId: user.id },
      });
    });
    return ok({ reservation });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request) {
  const { user, error } = await guard("reservations");
  if (error) return error;
  try {
    const body = await req.json();
    const id = str(body.id);
    const status = str(body.status);
    if (!["BOOKED", "SEATED", "CANCELLED", "DONE"].includes(status)) throw new Error("Status reservasi tidak valid");
    const reservation = await prisma.$transaction(async (tx) => {
      const res = await tx.reservation.findUniqueOrThrow({ where: { id } });
      assertBranch(user, res.branchId);
      const updated = await tx.reservation.update({ where: { id }, data: { status } });
      if (res.tableId) {
        if (status === "SEATED") await tx.diningTable.update({ where: { id: res.tableId }, data: { status: "OCCUPIED" } });
        else if (status === "CANCELLED" || status === "DONE") {
          const active = await tx.order.count({ where: { tableId: res.tableId, status: { in: ["PENDING", "PREPARING", "READY"] } } });
          const otherRes = await tx.reservation.count({ where: { tableId: res.tableId, id: { not: id }, status: "BOOKED" } });
          if (active === 0 && otherRes === 0) await tx.diningTable.update({ where: { id: res.tableId }, data: { status: "AVAILABLE" } });
        }
      }
      return updated;
    });
    return ok({ reservation });
  } catch (e) {
    return errorResponse(e);
  }
}
