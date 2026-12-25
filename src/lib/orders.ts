import { Prisma } from "@prisma/client";
import { calcOrderAmounts, pickNo, roundRp, toNum } from "./money";
import {
  postJournal,
  CASH_CODE,
  BANK_CODE,
  SALES_REVENUE_CODE,
  VAT_OUT_CODE,
  COGS_CODE,
  INVENTORY_CODE,
} from "./accounting";
import { consumeOrderItem } from "./inventory";

type Tx = Prisma.TransactionClient;

export type OrderItemInput = {
  menuItemId: string;
  qty: number;
  notes?: string | null;
  lineDiscount?: number;
  packageOptionIds?: string[];
};

export type PaymentInput = { method: string; amount: number; reference?: string };

export type CreateOrderInput = {
  branchId: string;
  userId?: string | null;
  tableId?: string | null;
  shiftId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  channel?: string; // DINE_IN | TAKEAWAY | QR | KIOSK | GOFOOD | GRABFOOD | SHOPEEFOOD
  orderType?: string; // DINE_IN | TAKEAWAY | DELIVERY
  guests?: number | null;
  notes?: string | null;
  items: OrderItemInput[];
  promotionId?: string | null;
  voucherCode?: string | null;
  manualDiscount?: number;
  manualDiscountPercent?: number;
  payments?: PaymentInput[];
  autoPayMethod?: string | null; // isi otomatis sejumlah total (untuk seed / integrasi)
  idempotencyKey?: string | null;
  orderNo?: string;
  createdAt?: Date;
  statusOverride?: string;
  skipFraud?: boolean;
  paidAtOverride?: Date;
  skipStock?: boolean;
};

function tierFor(points: number) {
  if (points >= 5000) return "PLATINUM";
  if (points >= 2000) return "GOLD";
  if (points >= 500) return "SILVER";
  return "BRONZE";
}

function stationOf(station?: string | null) {
  return station === "BAR" || station === "BOTH" ? station : "KITCHEN";
}

export async function createOrderCore(tx: Tx, input: CreateOrderInput) {
  if (input.idempotencyKey) {
    const existing = await tx.order.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { items: true, payments: true },
    });
    if (existing) return { order: existing, duplicate: true };
  }
  if (!input.items || input.items.length === 0) throw new Error("Keranjang masih kosong");

  const channel = input.channel || "DINE_IN";
  const orderType = input.orderType || (channel === "TAKEAWAY" ? "TAKEAWAY" : channel === "GOFOOD" || channel === "GRABFOOD" || channel === "SHOPEEFOOD" ? "DELIVERY" : "DINE_IN");

  const branch = await tx.branch.findUniqueOrThrow({ where: { id: input.branchId } });
  if (input.tableId) {
    const table = await tx.diningTable.findUnique({ where: { id: input.tableId } });
    if (!table || table.branchId !== branch.id) throw new Error("Meja tidak ditemukan di cabang ini");
  }

  const menuIds = [...new Set([...input.items.map((i) => i.menuItemId), ...input.items.flatMap((i) => i.packageOptionIds || [])])];
  const menus = await tx.menuItem.findMany({
    where: { id: { in: menuIds }, isActive: true },
    include: { branchItems: { where: { branchId: branch.id } }, packageGroups: { include: { options: true } } },
  });
  const menuMap = new Map(menus.map((m) => [m.id, m]));

  type BuiltItem = {
    menuItemId: string;
    name: string;
    qty: number;
    unitPrice: number;
    lineDiscount: number;
    lineTotal: number;
    notes?: string | null;
    packageOptions: { menuItemId: string; name: string; price: number }[];
    station: string;
    isFree: boolean;
  };

  const built: BuiltItem[] = [];
  for (const raw of input.items) {
    const menu = menuMap.get(raw.menuItemId);
    if (!menu) throw new Error("Menu tidak ditemukan atau sudah nonaktif");
    const bi = menu.branchItems[0];
    if (bi && !bi.isAvailable) throw new Error(`Menu ${menu.name} tidak tersedia di cabang ini`);
    const qty = Math.max(1, Math.floor(raw.qty));
    const options: { menuItemId: string; name: string; price: number }[] = [];
    const optionExtra = 0;
    const optionIds = [...new Set(raw.packageOptionIds || [])];
    if (optionIds.length > 0) {
      if (!menu.isPackage) throw new Error(`Menu ${menu.name} bukan paket`);
      for (const g of menu.packageGroups) {
        const chosen = optionIds.filter((id) => g.options.some((o) => o.componentId === id));
        if (chosen.length < g.minSelect || chosen.length > g.maxSelect) {
          throw new Error(`Pilihan untuk ${menu.name} (${g.name}) harus ${g.minSelect === g.maxSelect ? g.minSelect : `${g.minSelect}-${g.maxSelect}`} item`);
        }
      }
      for (const optId of optionIds) {
        if (!menu.packageGroups.some((g) => g.options.some((o) => o.componentId === optId))) {
          throw new Error(`Pilihan paket tidak valid untuk ${menu.name}`);
        }
        const comp = menuMap.get(optId);
        if (!comp) continue;
        options.push({ menuItemId: comp.id, name: comp.name, price: 0 });
      }
    }
    // Stasiun cetak: paket mengikuti komponen yang dipilih (mis. kopi + croissant = BOTH).
    let station = stationOf(menu.station);
    if (menu.isPackage && options.length > 0) {
      const parts = options.map((o) => stationOf(menuMap.get(o.menuItemId)?.station));
      const hasFood = parts.some((s) => s !== "BAR");
      const hasDrink = parts.some((s) => s !== "KITCHEN");
      station = hasFood && hasDrink ? "BOTH" : hasDrink ? "BAR" : "KITCHEN";
    }
    // Harga paket: harga menu (atau harga cabang) + selisih? Paket memakai harga menu paket.
    const unitPrice = roundRp(toNum(bi?.price ?? menu.price) + optionExtra);
    const qtyInt = qty;
    const lineDiscount = roundRp(Math.min(unitPrice * qtyInt, Math.max(0, raw.lineDiscount || 0)));
    built.push({
      menuItemId: menu.id,
      name: menu.name,
      qty: qtyInt,
      unitPrice,
      lineDiscount,
      lineTotal: roundRp(unitPrice * qtyInt - lineDiscount),
      notes: raw.notes || null,
      packageOptions: options,
      station,
      isFree: false,
    });
  }

  let subtotal = roundRp(built.reduce((s, i) => s + i.unitPrice * i.qty, 0));
  let lineDiscounts = roundRp(built.reduce((s, i) => s + i.lineDiscount, 0));

  // ── Promosi ──
  let promoDiscount = 0;
  let promotionName: string | null = null;
  if (input.promotionId) {
    const promo = await tx.promotion.findUnique({ where: { id: input.promotionId } });
    if (promo && promo.isActive && (!promo.branchId || promo.branchId === branch.id) && (!promo.channel || promo.channel === channel)) {
      const base = subtotal - lineDiscounts;
      if (base >= toNum(promo.minPurchase)) {
        promotionName = promo.name;
        if (promo.type === "PERCENT") promoDiscount = roundRp((base * toNum(promo.value)) / 100);
        else if (promo.type === "AMOUNT") promoDiscount = roundRp(Math.min(base, toNum(promo.value)));
        else if (promo.type === "FREE_ITEM" && promo.freeItemId) {
          const freeMenu = await tx.menuItem.findUnique({ where: { id: promo.freeItemId } });
          if (freeMenu) {
            built.push({
              menuItemId: freeMenu.id,
              name: `${freeMenu.name} (gratis)`,
              qty: 1,
              unitPrice: 0,
              lineDiscount: 0,
              lineTotal: 0,
              notes: `Promo ${promo.name}`,
              packageOptions: [],
              station: stationOf(freeMenu.station),
              isFree: true,
            });
          }
        }
      }
    }
  }

  // ── Voucher loyalitas ──
  let voucherDiscount = 0;
  let usedVoucher: { id: string } | null = null;
  if (input.voucherCode) {
    const voucher = await tx.voucher.findUnique({ where: { code: input.voucherCode.trim().toUpperCase() } });
    if (!voucher) throw new Error("Kode voucher tidak ditemukan");
    if (voucher.isRedeemed) throw new Error("Voucher sudah dipakai");
    if (voucher.customerId && voucher.customerId !== input.customerId) throw new Error("Voucher milik pelanggan lain");
    const base = subtotal - lineDiscounts - promoDiscount;
    const rawVoucher = voucher.discountType === "PERCENT" ? roundRp((base * toNum(voucher.value)) / 100) : roundRp(toNum(voucher.value));
    voucherDiscount = roundRp(Math.max(0, Math.min(base, rawVoucher)));
    usedVoucher = { id: voucher.id };
  }

  // ── Diskon manual ──
  let manualDiscount = Math.max(0, input.manualDiscount || 0);
  if (input.manualDiscountPercent && input.manualDiscountPercent > 0) {
    manualDiscount += roundRp(((subtotal - lineDiscounts - promoDiscount) * input.manualDiscountPercent) / 100);
  }
  manualDiscount = roundRp(manualDiscount);

  const amounts = calcOrderAmounts({
    subtotal,
    discount: lineDiscounts + promoDiscount + voucherDiscount + manualDiscount,
    serviceRate: branch.serviceRate,
    taxRate: branch.taxRate,
    dineIn: orderType === "DINE_IN",
  });
  const { discountTotal, netSubtotal, serviceCharge, tax, rounding, total } = amounts;

  // ── Pembayaran ──
  let payments = (input.payments || []).filter((p) => p.amount > 0);
  if (input.autoPayMethod) {
    const amt = input.autoPayMethod === "CASH" ? Math.ceil(total / 5000) * 5000 : total;
    payments = [{ method: input.autoPayMethod, amount: amt }];
  }
  const paidTotal = roundRp(payments.reduce((s, p) => s + p.amount, 0));
  const paymentStatus = payments.length > 0 && paidTotal + 0.5 >= total ? "PAID" : "UNPAID";
  if (payments.length > 0 && paidTotal + 0.5 < total) {
    throw new Error(`Pembayaran kurang ${Math.round(total - paidTotal).toLocaleString("id-ID")} dari total tagihan`);
  }
  const change = paymentStatus === "PAID" ? Math.max(0, roundRp(paidTotal - total)) : 0;

  // ── Deteksi risiko fraud (aturan sederhana) ──
  let fraudFlag = false;
  let fraudNote: string | null = null;
  if (!input.skipFraud) {
    if (subtotal > 0 && discountTotal / subtotal > 0.3) {
      fraudFlag = true;
      fraudNote = `Diskon ${Math.round((discountTotal / subtotal) * 100)}% dari subtotal`;
    } else if (payments.some((p) => p.method === "CASH") && change > 1_000_000) {
      fraudFlag = true;
      fraudNote = "Kembalian tunai di atas Rp 1.000.000";
    }
  }

  const status = input.statusOverride || "PENDING";
  const now = input.createdAt || new Date();
  const paidAt = paymentStatus === "PAID" ? input.paidAtOverride || input.createdAt || new Date() : null;
  // Batas waktu bayar tagihan belum lunas: QR/kiosk 30 menit, bill terbuka kasir 4 jam.
  const expireMinutes = channel === "QR" || channel === "KIOSK" ? 30 : 240;
  const expireAt = paymentStatus === "UNPAID" ? new Date(now.getTime() + expireMinutes * 60_000) : null;

  const order = await tx.order.create({
    data: {
      orderNo: input.orderNo || pickNo("INV"),
      branchId: branch.id,
      tableId: input.tableId || null,
      shiftId: input.shiftId || null,
      userId: input.userId || null,
      customerId: input.customerId || null,
      customerName: input.customerName || null,
      channel,
      orderType,
      status,
      paymentStatus,
      guests: input.guests || null,
      notes: input.notes || null,
      subtotal,
      discountTotal,
      serviceCharge,
      tax,
      rounding,
      total,
      paidTotal: paymentStatus === "PAID" ? paidTotal : 0,
      change,
      promotionId: promotionName ? input.promotionId : null,
      promotionName,
      fraudFlag,
      fraudNote,
      idempotencyKey: input.idempotencyKey || null,
      createdAt: now,
      paidAt,
      expireAt,
      items: {
        create: built.map((i) => ({
          menuItemId: i.menuItemId,
          name: i.name,
          qty: i.qty,
          unitPrice: i.unitPrice,
          lineDiscount: i.lineDiscount,
          lineTotal: i.lineTotal,
          notes: i.notes,
          packageOptions: i.packageOptions.length ? JSON.stringify(i.packageOptions) : null,
          station: i.station,
          isFree: i.isFree,
        })),
      },
      payments: payments.length
        ? {
            create: payments.map((p) => ({
              method: p.method,
              amount: roundRp(p.amount),
              reference: p.reference || null,
              paidAt: paidAt || now,
            })),
          }
        : undefined,
    },
    include: { items: true, payments: true },
  });

  // ── Stok & HPP (resep/BOM) ──
  let cogs = 0;
  if (!input.skipStock) {
    for (const item of built) {
      cogs += await consumeOrderItem(
        tx,
        branch.id,
        {
          menuItemId: item.menuItemId,
          qty: item.qty,
          packageOptionIds: item.packageOptions.map((o) => o.menuItemId),
        },
        { refId: order.id, createdBy: input.userId || null }
      );
    }
    cogs = roundRp(cogs);
    // Simpan HPP di pesanan agar pelunasan dan split bill tidak perlu menghitung ulang dari mutasi stok.
    if (cogs > 0) await tx.order.update({ where: { id: order.id }, data: { cogs } });
  }

  // ── Voucher, pelanggan, meja, jurnal ──
  if (usedVoucher) {
    await tx.voucher.update({ where: { id: usedVoucher.id }, data: { isRedeemed: true, redeemedAt: now } });
  }
  if (input.customerId && paymentStatus === "PAID") {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (customer) {
      const points = customer.points + Math.floor(total / 10000);
      await tx.customer.update({
        where: { id: customer.id },
        data: { points, tier: tierFor(points) },
      });
    }
  }
  if (input.tableId && orderType === "DINE_IN") {
    await tx.diningTable.update({ where: { id: input.tableId }, data: { status: "OCCUPIED" } });
  }

  if (paymentStatus === "PAID") {
    let remaining = total;
    let cashApplied = 0;
    let nonCashApplied = 0;
    for (const p of payments) {
      const applied = Math.min(remaining, p.amount);
      if (p.method === "CASH") cashApplied += applied;
      else nonCashApplied += applied;
      remaining = roundRp(remaining - applied);
    }
    cashApplied = roundRp(cashApplied);
    nonCashApplied = roundRp(nonCashApplied);
    const revenue = roundRp(netSubtotal + serviceCharge + rounding);
    await postJournal(tx, {
      branchId: branch.id,
      date: paidAt || now,
      memo: `Penjualan ${order.orderNo}`,
      refType: "ORDER",
      refId: order.id,
      createdBy: input.userId || null,
      lines: [
        ...(cashApplied ? [{ code: CASH_CODE, debit: cashApplied }] : []),
        ...(nonCashApplied ? [{ code: BANK_CODE, debit: nonCashApplied }] : []),
        ...(revenue ? [{ code: SALES_REVENUE_CODE, credit: revenue }] : []),
        ...(tax ? [{ code: VAT_OUT_CODE, credit: tax }] : []),
        ...(cogs ? [{ code: COGS_CODE, debit: cogs }] : []),
        ...(cogs ? [{ code: INVENTORY_CODE, credit: cogs }] : []),
      ],
    });
  }

  return { order: { ...order, cogs }, duplicate: false };
}
