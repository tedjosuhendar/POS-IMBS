import { prisma } from "./prisma";
import { cancelProviderAttempts } from "./gateway";
import { voidUnpaidOrder } from "./void-order";

/**
 * Membatalkan tagihan belum lunas yang melewati batas waktu bayar (QR, kiosk, bill terbuka).
 * Aman dijalankan berulang: hanya pesanan dengan expireAt <= now yang masih aktif yang diproses.
 */
export async function expireUnpaidOrders(opts?: { limit?: number; now?: Date }) {
  const now = opts?.now || new Date();
  const limit = opts?.limit ?? 50;
  const due = await prisma.order.findMany({
    where: {
      paymentStatus: "UNPAID",
      status: { in: ["PENDING", "PREPARING", "READY"] },
      expireAt: { not: null, lte: now },
    },
    select: { id: true, orderNo: true },
    orderBy: { expireAt: "asc" },
    take: limit,
  });

  let expired = 0;
  const errors: string[] = [];
  for (const row of due) {
    try {
      const res = await prisma.$transaction(
        (tx) =>
          voidUnpaidOrder(tx, {
            orderId: row.id,
            reason: "Kedaluwarsa otomatis: tagihan belum dibayar",
            actor: { id: null, name: "Sistem", approverId: null, approverName: "Sistem", auto: true },
            now,
          }),
        { timeout: 20000 }
      );
      void cancelProviderAttempts(res.cancelledIds);
      expired += 1;
    } catch (e) {
      // Pesanan bisa saja baru saja dibayar/dibatalkan; lewati dan lanjutkan yang lain.
      errors.push(`${row.orderNo}: ${e instanceof Error ? e.message : "gagal"}`);
    }
  }
  return { checked: due.length, expired, errors };
}
