import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, ok, str } from "@/lib/api";
import { resolveManagerApproval } from "@/lib/approval";
import { postJournal, CASH_CODE, BANK_CODE, SALES_REVENUE_CODE, VAT_OUT_CODE, COGS_CODE, INVENTORY_CODE } from "@/lib/accounting";
import { restockOrderItem } from "@/lib/inventory";
import { cancelProviderAttempts, markPendingCancelled } from "@/lib/gateway";
import { logAudit } from "@/lib/audit";
import { pickNo, roundRp, toNum } from "@/lib/money";

const REFUND_METHODS = ["CASH", "TRANSFER"];

/**
 * Refund penuh pesanan yang sudah lunas. Butuh PIN manajer (Super Admin / Admin POS).
 * Membuat jurnal balik, mengembalikan stok (opsional), dan menandai pesanan REFUNDED.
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
    const method = str(body.method).toUpperCase() || "CASH";
    const restock = body.restock !== false;
    if (!reason) throw new Error("Alasan refund wajib diisi");
    if (!approvalToken && !/^\d{4}$/.test(pin)) throw new Error("PIN manajer wajib diisi (4 digit) atau minta persetujuan manajer");
    if (!REFUND_METHODS.includes(method)) throw new Error("Metode refund harus CASH atau TRANSFER");

    const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
    if (!order) throw new Error("Pesanan tidak ditemukan");
    assertBranch(user, order.branchId);
    if (order.paymentStatus === "REFUNDED") throw new Error("Pesanan sudah di-refund");
    if (order.paymentStatus !== "PAID") throw new Error("Hanya pesanan lunas yang bisa di-refund");

    let cancelledIds: string[] = [];
    const result = await prisma.$transaction(
      async (tx) => {
        const fresh = await tx.order.findUnique({ where: { id }, include: { items: true } });
        if (!fresh) throw new Error("Pesanan tidak ditemukan");
        if (fresh.paymentStatus !== "PAID") throw new Error("Pesanan tidak bisa di-refund");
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
        cancelledIds = await markPendingCancelled(tx, fresh.id, now);

        // Jurnal balik: Dr Pendapatan + Dr PPN, Cr Kas/Bank sebesar total; HPP dikembalikan bila stok kembali.
        let stockCost = 0;
        if (restock) {
          for (const item of fresh.items) {
            if (!item.menuItemId || item.isFree) continue;
            let optionIds: string[] = [];
            if (item.packageOptions) {
              try {
                optionIds = (JSON.parse(item.packageOptions) as { menuItemId?: string }[]).map((p) => p.menuItemId || "").filter(Boolean);
              } catch {
                optionIds = [];
              }
            }
            stockCost += await restockOrderItem(tx, fresh.branchId, { menuItemId: item.menuItemId, qty: item.qty, packageOptionIds: optionIds }, { refId: fresh.id, createdBy: user.id });
          }
          stockCost = roundRp(stockCost);
        }
        const total = toNum(fresh.total);
        const tax = toNum(fresh.tax);
        const cogs = toNum(fresh.cogs);
        const cogsReversal = restock ? Math.min(cogs, stockCost || cogs) : 0;
        const creditAccount = method === "CASH" ? CASH_CODE : BANK_CODE;
        const revenue = roundRp(total - tax);
        const entry = await postJournal(tx, {
          branchId: fresh.branchId,
          date: now,
          memo: `Refund ${fresh.orderNo}: ${reason}`,
          refType: "REFUND",
          refId: fresh.id,
          createdBy: user.id,
          lines: [
            ...(revenue ? [{ code: SALES_REVENUE_CODE, debit: revenue }] : []),
            ...(tax ? [{ code: VAT_OUT_CODE, debit: tax }] : []),
            { code: creditAccount, credit: total },
            ...(cogsReversal ? [{ code: INVENTORY_CODE, debit: cogsReversal }] : []),
            ...(cogsReversal ? [{ code: COGS_CODE, credit: cogsReversal }] : []),
          ],
        });

        // Poin pelanggan ditarik kembali.
        if (fresh.customerId) {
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
            amount: total,
            reason,
            method,
            restock,
            approvedBy: approver.id,
            createdBy: user.id,
            journalNo: entry?.journalNo || null,
          },
        });

        await tx.order.update({
          where: { id: fresh.id },
          data: { paymentStatus: "REFUNDED", status: "CANCELLED", refundedAt: now, refundTotal: fresh.total },
        });
        if (fresh.tableId) {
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
          detail: { orderNo: fresh.orderNo, amount: total, reason, restock, approvedBy: approver.email, journalNo: entry?.journalNo },
        });
        return { refund, journalNo: entry?.journalNo || null };
      },
      { timeout: 20000 }
    );

    void cancelProviderAttempts(cancelledIds);
    return ok({ refund: result.refund, journalNo: result.journalNo });
  } catch (e) {
    return errorResponse(e);
  }
}
