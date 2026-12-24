import { prisma } from "@/lib/prisma";
import { createOrderCore } from "@/lib/orders";
import { errorResponse, fail, ok, str } from "@/lib/api";
import { clientIp, hit } from "@/lib/rate-limit";
import { publicOrderToken } from "@/lib/auth";
import { publicGatewayInfo } from "@/lib/midtrans";

// Pesanan mandiri dari QR meja atau Kiosk (tanpa login staf)
export async function POST(req: Request) {
  try {
    // Batasi pesanan anonim per IP agar stok tidak bisa dihabiskan lewat spam pesanan.
    if (!hit(`public-order:${clientIp(req)}`, 20, 60_000)) {
      return fail("Terlalu banyak pesanan dalam waktu singkat. Coba lagi sebentar.", 429);
    }
    const body = await req.json();
    const branchId = str(body.branchId);
    const channel = str(body.channel) === "KIOSK" ? "KIOSK" : "QR";
    const branch = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.isActive) throw new Error("Cabang tidak ditemukan");

    let tableId: string | null = null;
    if (str(body.tableId)) {
      const table = await prisma.diningTable.findUnique({ where: { id: str(body.tableId) } });
      if (!table || table.branchId !== branch.id) throw new Error("Meja tidak ditemukan di cabang ini");
      tableId = table.id;
    }
    if (channel === "QR" && !tableId) throw new Error("Pesanan QR butuh nomor meja");

    const items = (Array.isArray(body.items) ? body.items : []).map((i: { menuItemId: string; qty: number; notes?: string; packageOptionIds?: string[] }) => ({
      menuItemId: str(i.menuItemId),
      qty: Math.max(1, Math.floor(Number(i.qty) || 1)),
      notes: str(i.notes) || null,
      packageOptionIds: Array.isArray(i.packageOptionIds) ? i.packageOptionIds.map(str) : [],
    }));

    const { order } = await prisma.$transaction(
      (tx) =>
        createOrderCore(tx, {
          branchId: branch.id,
          tableId,
          channel,
          orderType: channel === "QR" ? "DINE_IN" : str(body.orderType) === "DINE_IN" ? "DINE_IN" : "TAKEAWAY",
          customerName: str(body.customerName) || (channel === "QR" ? "Tamu QR" : "Tamu Kiosk"),
          notes: str(body.notes) || null,
          items,
          skipFraud: true,
          idempotencyKey: str(body.idempotencyKey) || null,
        }),
      { timeout: 20000 }
    );

    return ok({
      order: { id: order.id, orderNo: order.orderNo, total: order.total, status: order.status, payToken: publicOrderToken(order.id) },
      gateway: publicGatewayInfo(),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
