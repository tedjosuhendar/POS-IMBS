import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { finalizeOrderPaid } from "./payments";
import { toNum } from "./money";
import {
  getGatewayConfig,
  chargeQris,
  chargeVa,
  chargeEwallet,
  EWALLET_METHODS,
  getTransactionStatus,
  cancelTransaction,
  mapTransactionState,
  parseExpiry,
  type GatewayMethod,
} from "./midtrans";

type Tx = Prisma.TransactionClient;
type PaymentRow = Prisma.PaymentGetPayload<object>;

export type GatewayPaymentView = {
  id: string;
  orderId: string;
  orderNo: string;
  method: string;
  amount: number;
  status: string;
  provider: string | null;
  transactionId: string | null;
  qrUrl: string | null;
  deeplinkUrl: string | null;
  vaNumber: string | null;
  bank: string | null;
  expiryTime: string | null;
};

export function paymentView(p: PaymentRow, orderNo: string): GatewayPaymentView {
  return {
    id: p.id,
    orderId: p.orderId,
    orderNo,
    method: p.method,
    amount: toNum(p.amount),
    status: p.status,
    provider: p.provider,
    transactionId: p.transactionId,
    qrUrl: p.qrUrl,
    deeplinkUrl: p.deeplinkUrl,
    vaNumber: p.vaNumber,
    bank: p.bank,
    expiryTime: p.expiryTime ? p.expiryTime.toISOString() : null,
  };
}

/** Tandai pembayaran gateway yang masih pending sebagai CANCELLED di database lokal. */
export async function markPendingCancelled(tx: Tx, orderId: string, now = new Date()) {
  const pending = await tx.payment.findMany({
    where: { orderId, status: "PENDING" },
    select: { id: true, merchantOrderId: true },
  });
  if (pending.length > 0) {
    await tx.payment.updateMany({
      where: { id: { in: pending.map((p) => p.id) } },
      data: { status: "CANCELLED", lastSyncedAt: now },
    });
  }
  return pending.map((p) => p.merchantOrderId).filter((x): x is string => !!x);
}

/** Batalkan transaksi pending di Midtrans secara best-effort (dipanggil setelah transaksi DB). */
export async function cancelProviderAttempts(merchantOrderIds: string[]) {
  if (merchantOrderIds.length === 0) return;
  const cfg = getGatewayConfig();
  if (!cfg.enabled) return;
  for (const id of merchantOrderIds) {
    try {
      await cancelTransaction(cfg, id);
    } catch {
      /* best-effort */
    }
  }
}

/**
 * Membuat (atau memakai ulang) pembayaran QRIS / VA di Midtrans untuk sebuah pesanan.
 * Baris pembayaran PENDING disimpan lebih dulu, baru gateway dipanggil.
 */
export async function startGatewayCharge(input: { orderId: string; method: GatewayMethod; bank?: string; origin?: string | null }) {
  const cfg = getGatewayConfig(input.origin);
  if (!cfg.enabled) throw new Error("Gateway pembayaran belum aktif; gunakan mode simulasi");
  const method = input.method;
  const isEwallet = EWALLET_METHODS.some((m) => m.code === method);
  if (method !== "QRIS" && method !== "VA" && !isEwallet) throw new Error("Metode gateway tidak dikenal");
  const bank = method === "VA" ? (input.bank || "").toLowerCase() : "";
  if (method === "VA" && !cfg.banks.includes(bank)) throw new Error("Bank virtual account tidak didukung");

  const prep = await prisma.$transaction(
    async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        include: { payments: { orderBy: { createdAt: "desc" } } },
      });
      if (!order) throw new Error("Pesanan tidak ditemukan");
      if (order.status === "CANCELLED") throw new Error("Pesanan sudah dibatalkan");
      if (order.paymentStatus === "PAID") throw new Error("Pesanan sudah dibayar");
      if (order.payments.some((p) => p.status === "SETTLED")) {
        throw new Error("Tagihan ini sudah dibayar sebagian; lunasi lewat kasir");
      }

      const now = Date.now();
      const reusable = order.payments.find(
        (p) =>
          p.status === "PENDING" &&
          p.provider === "MIDTRANS" &&
          p.method === method &&
          (method === "QRIS" ? !!p.qrUrl : method === "VA" ? !!p.vaNumber : !!(p.deeplinkUrl || p.qrUrl)) &&
          (!p.expiryTime || p.expiryTime.getTime() > now + 15_000) &&
          (method !== "VA" || p.bank === bank)
      );
      if (reusable) return { reuse: reusable, payment: null as PaymentRow | null, order, staleIds: [] as string[] };

      const stale = order.payments.filter((p) => p.status === "PENDING");
      if (stale.length > 0) {
        await tx.payment.updateMany({
          where: { id: { in: stale.map((p) => p.id) } },
          data: { status: "CANCELLED", lastSyncedAt: new Date() },
        });
      }

      const usedIds = new Set(order.payments.map((p) => p.merchantOrderId).filter(Boolean));
      let merchantOrderId = order.orderNo;
      let seq = order.payments.length + 1;
      while (usedIds.has(merchantOrderId)) merchantOrderId = `${order.orderNo}-${seq++}`;

      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          method,
          amount: toNum(order.total),
          status: "PENDING",
          provider: "MIDTRANS",
          merchantOrderId,
          reference: merchantOrderId,
          bank: bank || null,
        },
      });
      return {
        reuse: null as PaymentRow | null,
        payment,
        order,
        staleIds: stale.map((p) => p.merchantOrderId).filter((x): x is string => !!x),
      };
    },
    { timeout: 15000 }
  );

  if (prep.reuse) return { payment: prep.reuse, order: prep.order, reused: true };

  const payment = prep.payment!;
  const order = prep.order;
  void cancelProviderAttempts(prep.staleIds);

  const chargeAmount = toNum(payment.amount);
  const charged = method === "QRIS"
    ? await chargeQris(cfg, { orderId: payment.merchantOrderId!, amount: chargeAmount, customerName: order.customerName })
    : method === "VA"
      ? await chargeVa(cfg, { orderId: payment.merchantOrderId!, amount: chargeAmount, bank, customerName: order.customerName })
      : await chargeEwallet(cfg, {
          orderId: payment.merchantOrderId!,
          amount: chargeAmount,
          channel: method === "GOPAY" ? "gopay" : "shopeepay",
          customerName: order.customerName,
        });

  if (!charged.ok) {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "FAILED", lastSyncedAt: new Date() } });
    throw new Error(charged.error || "Gagal membuat pembayaran di gateway");
  }

  const durationMin = method === "VA" ? 60 : 15;
  const chargedExtra = charged as { qrUrl?: string | null; deeplinkUrl?: string | null; vaNumber?: string | null; bank?: string | null };
  const updated = await prisma.payment.update({
    where: { id: payment.id },
    data: {
      transactionId: charged.transactionId,
      qrUrl: method === "VA" ? null : (chargedExtra.qrUrl ?? null),
      deeplinkUrl: isEwallet ? (chargedExtra.deeplinkUrl ?? null) : null,
      vaNumber: method === "VA" ? (chargedExtra.vaNumber ?? payment.vaNumber) : null,
      bank: method === "VA" ? (chargedExtra.bank ?? payment.bank) : payment.bank,
      expiryTime: charged.expiryTime || new Date(Date.now() + durationMin * 60_000),
      lastSyncedAt: new Date(),
    },
  });
  return { payment: updated, order, reused: false };
}

/**
 * Menerapkan status dari webhook atau polling status Midtrans.
 * Idempoten dan monoton: status final (PAID/EXPIRED) tidak diturunkan oleh notifikasi terlambat.
 */
export async function applyGatewayPayload(paymentId: string, payload: Record<string, unknown>, source: "webhook" | "status") {
  const state = mapTransactionState(payload);
  const result = await prisma.$transaction(
    async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId }, include: { order: true } });
      if (!payment) return { changed: false, state: "NOT_FOUND", orderId: "" };
      const order = payment.order;

      // Jangan percaya nominal yang berbeda dari tagihan tersimpan.
      const gross = Number(payload.gross_amount);
      if (Number.isFinite(gross) && Math.abs(gross - toNum(payment.amount)) > 0.01) {
        console.error(`[gateway] nominal tidak cocok untuk ${payment.merchantOrderId}: provider=${String(payload.gross_amount)} lokal=${payment.amount}`);
        const note = `Nominal provider ${String(payload.gross_amount)} berbeda dari tagihan lokal ${toNum(payment.amount)}`;
        await tx.payment.update({
          where: { id: payment.id },
          data: { lastSyncedAt: new Date(), lastReconciledAt: new Date(), reconcileStatus: "MISMATCH", reconcileNote: note },
        });
        return { changed: false, state: "IGNORED", orderId: order.id };
      }

      const now = new Date();
      const transactionId = typeof payload.transaction_id === "string" ? payload.transaction_id : payment.transactionId;
      const base = { transactionId, lastSyncedAt: now };

      if (state === "PENDING") {
        if (payment.status !== "PENDING") return { changed: false, state, orderId: order.id };
        const vaNumbers = Array.isArray(payload.va_numbers) ? (payload.va_numbers as { bank?: string; va_number?: string }[]) : [];
        const vaNumber = vaNumbers[0]?.va_number || (typeof payload.permata_va_number === "string" ? payload.permata_va_number : payment.vaNumber);
        const bank = vaNumbers[0]?.bank || payment.bank;
        await tx.payment.update({
          where: { id: payment.id },
          data: { ...base, expiryTime: parseExpiry(payload) || payment.expiryTime, vaNumber, bank, lastReconciledAt: now, reconcileStatus: "PENDING", reconcileNote: null },
        });
        return { changed: true, state, orderId: order.id };
      }

      if (state === "PAID") {
        if (payment.status === "SETTLED") return { changed: false, state, orderId: order.id };
        if (order.paymentStatus === "PAID" || order.status === "CANCELLED") {
          // Sudah lunas lewat metode lain atau pesanan batal: catat kelebihan bayar, jangan jurnal dua kali.
          await tx.payment.update({
            where: { id: payment.id },
            data: { ...base, status: "OVERPAID", paidAt: now, lastReconciledAt: now, reconcileStatus: "OVERPAID", reconcileNote: "Dibayar setelah pesanan lunas lewat metode lain atau dibatalkan" },
          });
          console.warn(`[gateway] pembayaran ganda untuk ${order.orderNo}; perlu refund manual`);
          return { changed: true, state: "OVERPAID", orderId: order.id };
        }
        await tx.payment.update({
          where: { id: payment.id },
          data: { ...base, status: "SETTLED", paidAt: now, lastReconciledAt: now, reconcileStatus: "MATCHED", reconcileNote: null },
        });
        await tx.payment.updateMany({
          where: { orderId: order.id, id: { not: payment.id }, status: "PENDING" },
          data: { status: "CANCELLED", lastSyncedAt: now },
        });
        await finalizeOrderPaid(tx, {
          order,
          applied: [{ method: payment.method, amount: toNum(payment.amount) }],
          paidTotal: toNum(order.total),
          change: 0,
          at: now,
          userId: null,
        });
        return { changed: true, state, orderId: order.id };
      }

      if (state === "EXPIRED" || state === "FAILED") {
        if (payment.status !== "PENDING") return { changed: false, state, orderId: order.id };
        await tx.payment.update({ where: { id: payment.id }, data: { ...base, status: state, lastReconciledAt: now, reconcileStatus: state } });
        return { changed: true, state, orderId: order.id };
      }

      return { changed: false, state, orderId: order.id };
    },
    { timeout: 20000 }
  );

  if (result.changed) console.info(`[gateway] ${source} → ${result.state} (payment ${paymentId})`);
  return result;
}

/** Polling status ke Midtrans untuk satu pembayaran, lalu terapkan hasilnya ke database. */
export async function syncGatewayPayment(paymentId: string) {
  const cfg = getGatewayConfig();
  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { order: true } });
  if (!payment) throw new Error("Pembayaran tidak ditemukan");
  if (!cfg.enabled || payment.provider !== "MIDTRANS" || payment.status !== "PENDING" || !payment.merchantOrderId) {
    return { payment, order: payment.order, syncError: null as string | null };
  }
  const res = await getTransactionStatus(cfg, payment.merchantOrderId);
  if (!res.ok) {
    return { payment, order: payment.order, syncError: res.httpStatus === 404 ? "Transaksi belum ditemukan di Midtrans" : res.error || "Gagal mengecek status" };
  }
  await applyGatewayPayload(payment.id, res.data, "status");
  const fresh = await prisma.payment.findUniqueOrThrow({
    where: { id: payment.id },
    include: { order: { include: { items: true, payments: { where: { status: "SETTLED" }, orderBy: { createdAt: "asc" } }, table: true } } },
  });
  return { payment: fresh, order: fresh.order, syncError: null as string | null };
}
