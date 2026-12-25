import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, fail, guard, num, ok, str } from "@/lib/api";
import { resolveManagerApproval } from "@/lib/approval";
import { postJournal, CASH_CODE, BANK_CODE, SALES_REVENUE_CODE, VAT_OUT_CODE, COGS_CODE, INVENTORY_CODE } from "@/lib/accounting";
import { restockOrderItem } from "@/lib/inventory";
import { cancelProviderAttempts, markPendingCancelled } from "@/lib/gateway";
import { logAudit } from "@/lib/audit";
import { packageOptionIds } from "@/lib/item-options";
import { getGatewayConfig, refundTransaction } from "@/lib/midtrans";
import { pickNo, roundRp, toNum } from "@/lib/money";

const REFUND_METHODS = ["CASH", "TRANSFER", "MIDTRANS"];

/**
 * Refund penuh atau sebagian pesanan yang sudah lunas. Butuh persetujuan manajer
 * (token sekali pakai atau PIN). Membuat jurnal balik, mengembalikan stok untuk refund penuh,
 * dan bila pesanan dibayar lewat Midtrans, memanggil refund gateway lebih dulu.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    const reason = str(body.reason);
    const pin = str(body.managerPin);
    const approvalToken = str(body.approvalToken);
    const restockRequested = body.restock !== false;
    if (!reason) throw new Error("Alasan refund wajib diisi");
    if (!approvalToken && !/^\d{4}$/.test(pin)) throw new Error("PIN manajer wajib diisi (4 digit) atau minta persetujuan manajer");

    const order = await prisma.order.findUnique({ where: { id }, include: { items: true, payments: { orderBy: { createdAt: "desc" } } } });
    if (!order) throw new Error("Pesanan tidak ditemukan");
    assertBranch(user, order.branchId);
    if (order.paymentStatus === "REFUNDED") throw new Error("Pesanan sudah di-refund penuh");
    if (order.paymentStatus !== "PAID") throw new Error("Hanya pesanan lunas yang bisa di-refund");

    const total = toNum(order.total);
    const remaining = roundRp(total - toNum(order.refundTotal));
    if (remaining <= 0.5) throw new Error("Pesanan sudah di-refund penuh");

    const requested = body.amount === undefined || body.amount === null || body.amount === ""
      ? remaining
      : roundRp(num(body.amount));
    if (requested <= 0) throw new Error("Jumlah refund harus lebih dari 0");
    if (requested > remaining + 0.5) throw new Error(`Jumlah refund melebihi sisa yang bisa di-refund (${remaining.toLocaleString("id-ID")})`);
    const isFull = requested >= remaining - 0.5;

    const gatewayPayment = order.payments.find((p) => p.status === "SETTLED" && p.provider === "MIDTRANS" && !!p.merchantOrderId);
    let method = str(body.method).toUpperCase();
    if (!method) method = gatewayPayment ? "MIDTRANS" : "CASH";
    if (!REFUND_METHODS.includes(method)) throw new Error("Metode refund harus CASH, TRANSFER, atau MIDTRANS");
    if (method === "MIDTRANS") {
      if (!getGatewayConfig().enabled) throw new Error("Gateway pembayaran belum aktif");
      if (!gatewayPayment) throw new Error("Pesanan ini tidak dibayar lewat Midtrans; pilih CASH atau TRANSFER");
    }
    // Stok hanya dikembalikan penuh untuk refund penuh agar jumlah stok tidak berlebih.
    const restockEffective = restockRequested && isFull;

    const gatewayRefundKey = `RF-${order.orderNo}-${randomBytes(4).toString("hex")}`;
    let gatewayRefundId: string | null = null;
    if (method === "MIDTRANS") {
      const gw = await refundTransaction(getGatewayConfig(), gatewayPayment!.merchantOrderId!, {
        amount: isFull ? undefined : requested,
        reason,
        refundKey: gatewayRefundKey,
      });
      if (!gw.ok) return fail(gw.error || "Refund gateway gagal", 400);
      gatewayRefundId = gw.refundKey;
    }

    let cancelledIds: string[] = [];
    const result = await prisma.$transaction(
      async (tx) => {
        const fresh = await tx.order.findUnique({ where: { id }, include: { items: true } });
        if (!fresh) throw new Error("Pesanan tidak ditemukan");
        if (fresh.paymentStatus !== "PAID") throw new Error("Pesanan tidak bisa di-refund");
        const currentRemaining = roundRp(toNum(fresh.total) - toNum(fresh.refundTotal));
        if (requested > currentRemaining + 0.5) throw new Error("Sisa refund berubah; muat ulang halaman lalu coba lagi");

        // Persetujuan manajer: token sekali pakai atau PIN langsung (dibatasi percobaannya).
        const approver = await resolveManagerApproval(tx, {
          req,
          actor: { id: user.id, name: user.name },
          pin,
          token: approvalToken || undefined,
          purpose: "REFUND",
          entityId: fresh.id,
          branchId: fresh.branchId,
        });
        const now = new Date();
        if (isFull) cancelledIds = await markPendingCancelled(tx, fresh.id, now);

        // Jurnal balik: Dr Pendapatan + Dr PPN, Cr Kas/Bank sebesar nominal; HPP dikembalikan bila stok kembali.
        let stockCost = 0;
        if (restockEffective) {
          for (const item of fresh.items) {
            if (!item.menuItemId || item.isFree) continue;
            stockCost += await restockOrderItem(
              tx,
              fresh.branchId,
              { menuItemId: item.menuItemId, qty: item.qty, packageOptionIds: packageOptionIds(item.packageOptions) },
              { refId: fresh.id, createdBy: user.id }
            );
          }
          stockCost = roundRp(stockCost);
        }
        const taxTotal = toNum(fresh.tax);
        const cogs = toNum(fresh.cogs);
        const taxShare = isFull ? taxTotal : roundRp((taxTotal * requested) / Math.max(1, total));
        const revenueShare = roundRp(requested - taxShare);
        const cogsReversal = restockEffective ? Math.min(cogs, stockCost || cogs) : 0;
        const creditAccount = method === "CASH" ? CASH_CODE : BANK_CODE;
        const entry = await postJournal(tx, {
          branchId: fresh.branchId,
          date: now,
          memo: `Refund ${isFull ? "penuh" : "sebagian"} ${fresh.orderNo}: ${reason}`,
          refType: "REFUND",
          refId: fresh.id,
          createdBy: user.id,
          lines: [
            ...(revenueShare ? [{ code: SALES_REVENUE_CODE, debit: revenueShare }] : []),
            ...(taxShare ? [{ code: VAT_OUT_CODE, debit: taxShare }] : []),
            { code: creditAccount, credit: requested },
            ...(cogsReversal ? [{ code: INVENTORY_CODE, debit: cogsReversal }] : []),
            ...(cogsReversal ? [{ code: COGS_CODE, credit: cogsReversal }] : []),
          ],
        });

        // Poin pelanggan ditarik kembali hanya pada refund penuh.
        if (isFull && fresh.customerId) {
          const customer = await tx.customer.findUnique({ where: { id: fresh.customerId } });
          if (customer) {
            const points = Math.max(0, customer.points - Math.floor(total / 10000));
            await tx.customer.update({ where: { id: customer.id }, data: { points } });
          }
        }

        const refund = await tx.refund.create({
          data: {
            refundNo: pickNo("RF"),
            orderId: fresh.id,
            branchId: fresh.branchId,
            amount: requested,
            reason,
            method,
            restock: restockEffective,
            approvedBy: approver.id,
            createdBy: user.id,
            journalNo: entry?.journalNo || null,
            provider: method === "MIDTRANS" ? "MIDTRANS" : null,
            gatewayRefundId,
            status: "DONE",
          },
        });

        const newRefundTotal = roundRp(toNum(fresh.refundTotal) + requested);
        const fullyRefunded = newRefundTotal >= total - 0.5;
        await tx.order.update({
          where: { id: fresh.id },
          data: {
            refundTotal: newRefundTotal,
            paymentStatus: fullyRefunded ? "REFUNDED" : "PAID",
            status: fullyRefunded ? "CANCELLED" : fresh.status,
            refundedAt: fullyRefunded ? now : fresh.refundedAt,
            ...(fullyRefunded ? { expireAt: null } : {}),
          },
        });
        if (gatewayPayment) {
          await tx.payment.update({
            where: { id: gatewayPayment.id },
            data: {
              reconcileStatus: fullyRefunded ? "REFUNDED" : "PARTIAL_REFUND",
              reconcileNote: `Refund ${fullyRefunded ? "penuh" : "sebagian"} Rp ${Math.round(requested).toLocaleString("id-ID")}`,
              lastReconciledAt: now,
            },
          });
        }
        if (fullyRefunded && fresh.tableId) {
          const others = await tx.order.count({ where: { tableId: fresh.tableId, id: { not: fresh.id }, status: { in: ["PENDING", "PREPARING", "READY"] } } });
          if (others === 0) await tx.diningTable.update({ where: { id: fresh.tableId }, data: { status: "AVAILABLE" } });
        }
        await logAudit(tx, {
          userId: user.id,
          userName: user.name,
          branchId: fresh.branchId,
          action: "REFUND",
          entity: "Order",
          entityId: fresh.id,
          detail: {
            orderNo: fresh.orderNo,
            amount: requested,
            full: fullyRefunded,
            reason,
            method,
            restock: restockEffective,
            approvedBy: approver.email,
            journalNo: entry?.journalNo,
            gatewayRefundId,
            remaining: roundRp(total - newRefundTotal),
          },
        });
        return { refund, journalNo: entry?.journalNo || null, fullyRefunded, remaining: roundRp(total - newRefundTotal) };
      },
      { timeout: 20000 }
    );

    void cancelProviderAttempts(cancelledIds);
    return ok({ refund: result.refund, journalNo: result.journalNo, fullyRefunded: result.fullyRefunded, remaining: result.remaining });
  } catch (e) {
    return errorResponse(e);
  }
}
