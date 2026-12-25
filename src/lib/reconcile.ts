import { prisma } from "./prisma";
import { getGatewayConfig } from "./midtrans";
import { syncGatewayPayment } from "./gateway";

/**
 * Pencocokan terjadwal status pembayaran Midtrans:
 * - cek ulang transaksi PENDING yang notifikasinya mungkin terlewat,
 * - isi status rekonsiliasi transaksi final yang belum ditandai,
 * - laporkan jumlah selisih nominal (MISMATCH) untuk ditindaklanjuti.
 */
export async function reconcilePayments(opts?: { limit?: number }) {
  const cfg = getGatewayConfig();
  const limit = opts?.limit ?? 50;
  if (!cfg.enabled) {
    const mismatch = await prisma.payment.count({ where: { reconcileStatus: "MISMATCH" } });
    return { gatewayEnabled: false, checked: 0, synced: 0, errors: [] as string[], pending: 0, mismatches: mismatch };
  }

  const pendingRows = await prisma.payment.findMany({
    where: { provider: "MIDTRANS", status: "PENDING", merchantOrderId: { not: null } },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true, merchantOrderId: true },
  });

  let synced = 0;
  const errors: string[] = [];
  for (const row of pendingRows) {
    try {
      await syncGatewayPayment(row.id);
      synced += 1;
    } catch (e) {
      errors.push(`${row.merchantOrderId}: ${e instanceof Error ? e.message : "gagal"}`);
    }
  }

  // Transaksi final dari webhook/charge yang belum punya status rekonsiliasi.
  const finalRows = await prisma.payment.findMany({
    where: {
      provider: "MIDTRANS",
      reconcileStatus: null,
      status: { in: ["SETTLED", "OVERPAID", "EXPIRED", "FAILED", "CANCELLED"] },
    },
    take: limit,
    select: { id: true, status: true },
  });
  for (const row of finalRows) {
    await prisma.payment.update({
      where: { id: row.id },
      data: {
        lastReconciledAt: new Date(),
        reconcileStatus: row.status === "SETTLED" ? "MATCHED" : row.status,
        reconcileNote: row.status === "CANCELLED" ? "Dibatalkan sebelum dibayar" : undefined,
      },
    });
  }

  const [pending, mismatches] = await Promise.all([
    prisma.payment.count({ where: { provider: "MIDTRANS", status: "PENDING" } }),
    prisma.payment.count({ where: { reconcileStatus: "MISMATCH" } }),
  ]);

  return { gatewayEnabled: true, checked: pendingRows.length, synced, errors, pending, mismatches };
}
