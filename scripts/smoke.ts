/* Uji asap alur inti terhadap server yang berjalan (http://localhost:3000). */
import { PrismaClient } from "@prisma/client";
import { calcOrderAmounts, toNum } from "../src/lib/money";
import { printerErrorMessage } from "../src/lib/escpos-web";
import { buildBillEscPos, buildKitchenTicketEscPos, buildReceiptEscPos, buildShiftReportEscPos, buildTicketForTarget } from "../src/lib/escpos";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { dateKey as wibDateKey } from "../src/lib/time";

const prisma = new PrismaClient();
const BASE = process.env.SMOKE_BASE || "http://localhost:3000";
let passed = 0;
let failed = 0;

function check(name: string, cond: boolean, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name} ${extra}`);
  }
}

async function login(email: string, password = "demo1234") {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login gagal ${email}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return cookie;
}

async function api(path: string, cookie: string, method = "POST", body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  const kemang = await prisma.branch.findUniqueOrThrow({ where: { code: "KMG" } });
  const ck = await prisma.branch.findUniqueOrThrow({ where: { code: "CK" } });
  const senopati = await prisma.branch.findUniqueOrThrow({ where: { code: "SNP" } });
  const menuKopi = await prisma.menuItem.findUniqueOrThrow({ where: { sku: "KP-01" } });
  const menuSnack = await prisma.menuItem.findUniqueOrThrow({ where: { sku: "SN-01" } });
  const beans = await prisma.stockItem.findUniqueOrThrow({ where: { sku: "BB-01" } });
  const sambal = await prisma.stockItem.findUniqueOrThrow({ where: { sku: "BB-22" } });
  const cabai = await prisma.stockItem.findUniqueOrThrow({ where: { sku: "BB-10" } });
  const tableK01 = await prisma.diningTable.findFirstOrThrow({ where: { branchId: kemang.id, code: "K01" } });
  const supplier = await prisma.supplier.findFirstOrThrow({});
  const budget = await prisma.budget.findFirstOrThrow({ where: { branchId: kemang.id } });

  const kasir = await login("kasir.kemang@imbs.id");
  const admin = await login("admin@imbs.id");
  const dapur = await login("dapur@imbs.id");
  const adminPos = await login("adminpos@imbs.id");
  const gudang = await login("gudang@imbs.id");
  const paketKopi = await prisma.menuItem.findUniqueOrThrow({ where: { sku: "PK-01" } });

  console.log("1. POS: pesanan tunai → stok terpotong, jurnal terbentuk");
  const beforeBeans = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } }))!.qty;
  const orderRes = await api("/api/pos/orders", kasir, "POST", {
    branchId: kemang.id,
    channel: "TAKEAWAY",
    items: [{ menuItemId: menuKopi.id, qty: 2 }],
    payments: [{ method: "CASH", amount: 100000 }],
    idempotencyKey: `smoke-${Date.now()}`,
  });
  check("POST /api/pos/orders 200", orderRes.status === 200, JSON.stringify(orderRes.data).slice(0, 200));
  const order = orderRes.data.order;
  check("total = 62.160 (PPN 11%, tanpa service takeaway)", order?.total === 62160, `total=${order?.total}`);
  check("kembalian = 37.840", order?.change === 37840, `change=${order?.change}`);
  const afterBeans = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } }))!.qty;
  check("stok biji kopi berkurang 36 gram", Math.abs(beforeBeans - afterBeans - 36) < 0.001, `${beforeBeans} → ${afterBeans}`);
  const journals = await prisma.journalEntry.findMany({ where: { refType: "ORDER", refId: order.id }, include: { lines: true } });
  check("jurnal penjualan terbentuk", journals.length === 1);
  const jl = journals[0]?.lines || [];
  const dr = jl.reduce((s, l) => s + toNum(l.debit), 0);
  const cr = jl.reduce((s, l) => s + toNum(l.credit), 0);
  check("jurnal seimbang", Math.abs(dr - cr) < 0.01 && dr > 0, `Dr ${dr} Cr ${cr}`);
  check("PPN keluaran 6.160", jl.some((l) => toNum(l.credit) === 6160), JSON.stringify(jl.map((l) => [l.debit, l.credit])));
  check("nominal pesanan dari API berupa number", typeof order?.total === "number" && typeof order?.tax === "number", `total=${typeof order?.total} tax=${typeof order?.tax}`);
  const taxCalc = calcOrderAmounts({ subtotal: 56000, serviceRate: 5, taxRate: 11, dineIn: true });
  check("modul pajak terpusat: 56.000 + service 5% + PPN 11% = 65.268", taxCalc.serviceCharge === 2800 && taxCalc.tax === 6468 && taxCalc.total === 65268, JSON.stringify(taxCalc));

  console.log("2. QR self-order → dilunasi kasir");
  const qrRes = await api("/api/public/orders", "", "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "QR",
    customerName: "Smoke QR",
    items: [{ menuItemId: menuSnack.id, qty: 1 }],
  });
  check("POST /api/public/orders 200", qrRes.status === 200, JSON.stringify(qrRes.data).slice(0, 200));
  const qrOrder = qrRes.data.order;
  check("QR order UNPAID", qrOrder?.id && (await prisma.order.findUnique({ where: { id: qrOrder.id } }))?.paymentStatus === "UNPAID");
  const payRes = await api(`/api/orders/${qrOrder.id}/pay`, kasir, "POST", { payments: [{ method: "QRIS", amount: qrOrder.total }] });
  check("pelunasan QR 200", payRes.status === 200, JSON.stringify(payRes.data).slice(0, 200));
  check("status jadi PAID", payRes.data.order?.paymentStatus === "PAID");
  const qrJournal = await prisma.journalEntry.count({ where: { refType: "ORDER", refId: qrOrder.id } });
  check("jurnal pelunasan terbentuk", qrJournal === 1);
  const qrFull = await prisma.order.findUniqueOrThrow({ where: { id: qrOrder.id } });
  check("HPP tersimpan di pesanan", toNum(qrFull.cogs) > 0, `cogs=${qrFull.cogs}`);
  const qrJournalRow = await prisma.journalEntry.findFirst({ where: { refType: "ORDER", refId: qrOrder.id }, include: { lines: true } });
  check("jurnal pelunasan memuat HPP", !!qrJournalRow && qrJournalRow.lines.some((l) => toNum(l.debit) === toNum(qrFull.cogs) && toNum(l.debit) > 0));

  console.log("2b. Keamanan: pemisahan peran, cabang kasir, validasi paket");
  const qr2 = await api("/api/public/orders", "", "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "QR",
    customerName: "Smoke QR 2",
    items: [{ menuItemId: menuSnack.id, qty: 1 }],
  });
  const kitchenPay = await api(`/api/orders/${qr2.data.order.id}/pay`, dapur, "POST", { payments: [{ method: "CASH", amount: qr2.data.order.total }] });
  check("dapur tidak boleh melunasi pesanan (403)", kitchenPay.status === 403, `status ${kitchenPay.status}`);
  const kitchenShift = await api("/api/pos/shifts", dapur, "POST", { action: "close", branchId: kemang.id, closingCash: 0 });
  check("dapur tidak boleh menutup shift (403)", kitchenShift.status === 403, `status ${kitchenShift.status}`);
  const crossBranch = await api("/api/pos/orders", kasir, "POST", {
    branchId: senopati.id,
    channel: "TAKEAWAY",
    items: [{ menuItemId: menuKopi.id, qty: 1 }],
    payments: [{ method: "CASH", amount: 100000 }],
  });
  check("kasir ditolak membuat pesanan di cabang lain", crossBranch.status === 400, `status ${crossBranch.status}`);
  const escalate = await api("/api/settings/users", adminPos, "POST", { name: "Escalate", email: "escalate@imbs.id", role: "SUPER_ADMIN", pin: "1234", password: "demo1234" });
  check("admin POS tidak boleh membuat Super Admin (403)", escalate.status === 403, `status ${escalate.status}`);
  const resOther = await api("/api/reservations", kasir, "POST", {
    branchId: senopati.id,
    customerName: "Smoke Lintas Cabang",
    phone: "081299990001",
    dateTime: new Date(Date.now() + 86400000).toISOString(),
    pax: 2,
  });
  check("kasir ditolak membuat reservasi di cabang lain", resOther.status === 400, `status ${resOther.status}`);
  const resOwn = await api("/api/reservations", kasir, "POST", {
    branchId: kemang.id,
    customerName: "Smoke Reservasi",
    phone: "081299990002",
    dateTime: new Date(Date.now() + 86400000).toISOString(),
    pax: 2,
  });
  check("kasir boleh membuat reservasi di cabangnya (200)", resOwn.status === 200, `status ${resOwn.status}`);
  const lockedNoBranch = await api("/api/settings/users", admin, "POST", {
    name: "Smoke Tanpa Cabang",
    email: "smoke-tanpa-cabang@imbs.id",
    role: "KASIR",
    pin: "1234",
    password: "demo1234",
  });
  check("pengguna peran terkunci tanpa cabang ditolak", lockedNoBranch.status === 400, `status ${lockedNoBranch.status}`);
  await prisma.user.deleteMany({ where: { email: "smoke-dengan-cabang@imbs.id" } });
  const lockedWithBranch = await api("/api/settings/users", admin, "POST", {
    name: "Smoke Dengan Cabang",
    email: "smoke-dengan-cabang@imbs.id",
    role: "KASIR",
    branchId: kemang.id,
    pin: "1234",
    password: "demo1234",
  });
  check("pengguna peran terkunci dengan cabang diterima (200)", lockedWithBranch.status === 200, `status ${lockedWithBranch.status}`);
  await prisma.user.deleteMany({ where: { email: "smoke-dengan-cabang@imbs.id" } });
  const adminPosSettings = await fetch(`${BASE}/settings`, { headers: { cookie: adminPos }, redirect: "manual" });
  const adminPosHtml = await adminPosSettings.text();
  check(
    "halaman Pengaturan Admin POS tidak memuat data pengguna",
    adminPosSettings.status === 200 && !adminPosHtml.includes("kasir.kemang@imbs.id"),
    `status ${adminPosSettings.status}`,
  );
  const adminSettings = await fetch(`${BASE}/settings`, { headers: { cookie: admin }, redirect: "manual" });
  const adminHtml = await adminSettings.text();
  check("halaman Pengaturan Super Admin memuat data pengguna", adminSettings.status === 200 && adminHtml.includes("kasir.kemang@imbs.id"));
  const badPkg = await api("/api/pos/orders", kasir, "POST", {
    branchId: kemang.id,
    channel: "TAKEAWAY",
    items: [{ menuItemId: paketKopi.id, qty: 1, packageOptionIds: [menuSnack.id] }],
    payments: [{ method: "CASH", amount: 100000 }],
  });
  check("pilihan paket tidak valid ditolak", badPkg.status === 400, `status ${badPkg.status}`);

  console.log("3. Bill meja + split bill");
  const billRes = await api("/api/pos/orders", kasir, "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "DINE_IN",
    items: [
      { menuItemId: menuKopi.id, qty: 1 },
      { menuItemId: menuSnack.id, qty: 1 },
    ],
  });
  check("simpan tagihan (unpaid) 200", billRes.status === 200, JSON.stringify(billRes.data).slice(0, 200));
  const bill = billRes.data.order;
  check("bill UNPAID", bill?.paymentStatus === "UNPAID");
  const itemKopi = bill.items.find((i: { name: string }) => i.name.includes("Kopi"));
  const itemSnack = bill.items.find((i: { name: string }) => i.name.includes("Kentang"));
  check("stasiun cetak item tersimpan (minuman BAR, makanan KITCHEN)", itemKopi?.station === "BAR" && itemSnack?.station === "KITCHEN", `${itemKopi?.station}/${itemSnack?.station}`);
  const splitRes = await api(`/api/orders/${bill.id}/split`, kasir, "POST", { itemIds: [itemKopi.id] });
  check("split bill 200", splitRes.status === 200, JSON.stringify(splitRes.data).slice(0, 200));
  check("tagihan baru berisi 1 item", splitRes.data.created?.items?.length === 1);
  const movedSubtotal = 28000;
  const expectedMoved = Math.round(movedSubtotal * 1.05 * 1.11);
  check("total tagihan pisahan benar (service 5% + PPN 11%)", splitRes.data.created?.total === expectedMoved, `got ${splitRes.data.created?.total} expected ${expectedMoved}`);
  const billAfter = await prisma.order.findUniqueOrThrow({ where: { id: bill.id } });
  const movedAfter = await prisma.order.findUniqueOrThrow({ where: { id: splitRes.data.created.id } });
  check("HPP teralokasi saat split bill", toNum(movedAfter.cogs) > 0 && Math.abs(toNum(movedAfter.cogs) + toNum(billAfter.cogs) - toNum(bill.cogs)) < 0.01, `${bill.cogs} → ${movedAfter.cogs} + ${billAfter.cogs}`);

  console.log("4. Purchasing: PO → terima barang → bayar");
  const stockBefore = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } }))!.qty;
  const budgetBefore = (await prisma.budget.findUniqueOrThrow({ where: { id: budget.id } })).usedAmount;
  const poRes = await api("/api/purchasing/orders", admin, "POST", {
    branchId: kemang.id,
    supplierId: supplier.id,
    budgetId: budget.id,
    notes: "Smoke PO",
    items: [{ itemId: beans.id, qty: 1000, price: 260 }],
  });
  check("buat PO 200", poRes.status === 200, JSON.stringify(poRes.data).slice(0, 200));
  const po = poRes.data.po;
  const budgetAfter = (await prisma.budget.findUniqueOrThrow({ where: { id: budget.id } })).usedAmount;
  check("anggaran terpotong 260.000", Math.abs(toNum(budgetAfter) - toNum(budgetBefore) - 260000) < 0.01, `${budgetBefore} → ${budgetAfter}`);
  const overBudget = await api("/api/purchasing/orders", admin, "POST", {
    branchId: kemang.id,
    supplierId: supplier.id,
    budgetId: budget.id,
    items: [{ itemId: beans.id, qty: 1000000, price: 100 }],
  });
  check("PO melebihi anggaran ditolak", overBudget.status === 400);
  const gudangReceive = await api(`/api/purchasing/orders/${po.id}/receive`, gudang, "POST", { notes: "Smoke lintas cabang" });
  check("gudang ditolak menerima PO cabang lain", gudangReceive.status === 400, `status ${gudangReceive.status}`);
  const gudangPay = await api(`/api/purchasing/orders/${po.id}/pay`, gudang, "POST", { amount: 1000, method: "TRANSFER" });
  check("gudang ditolak membayar PO cabang lain", gudangPay.status === 400, `status ${gudangPay.status}`);
  const grRes = await api(`/api/purchasing/orders/${po.id}/receive`, admin, "POST", { notes: "Smoke terima" });
  check("terima barang 200", grRes.status === 200, JSON.stringify(grRes.data).slice(0, 200));
  const stockAfterReceipt = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } }))!.qty;
  check("stok bertambah 1000", Math.abs(stockAfterReceipt - stockBefore - 1000) < 0.001);
  const grJournal = await prisma.journalEntry.findFirst({ where: { refType: "GOODS_RECEIPT", refId: grRes.data.gr.id }, include: { lines: true } });
  check("jurnal GR: Dr persediaan / Cr utang", !!grJournal && grJournal.lines.some((l) => toNum(l.debit) === 260000) && grJournal.lines.some((l) => toNum(l.credit) === 260000));
  const poPayRes = await api(`/api/purchasing/orders/${po.id}/pay`, admin, "POST", { amount: 260000, method: "TRANSFER" });
  check("bayar PO 200", poPayRes.status === 200, JSON.stringify(poPayRes.data).slice(0, 200));
  const poAfter = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
  check("PO lunas", Math.abs(toNum(poAfter.paidAmount) - 260000) < 0.01);

  console.log("5. Produksi BOM bertingkat: Sambal Geprek (bahan setengah jadi)");
  const bomSambal = await prisma.bom.findFirstOrThrow({ where: { productType: "STOCK", productId: sambal.id } });
  const sambalBefore = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: sambal.id, branchId: ck.id } } }))!.qty;
  const cabaiBefore = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: cabai.id, branchId: ck.id } } }))!.qty;
  const prodRes = await api("/api/production/orders", admin, "POST", { branchId: ck.id, bomId: bomSambal.id, qty: 1 });
  check("produksi 200", prodRes.status === 200, JSON.stringify(prodRes.data).slice(0, 200));
  const sambalAfter = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: sambal.id, branchId: ck.id } } }))!.qty;
  const cabaiAfter = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: cabai.id, branchId: ck.id } } }))!.qty;
  check("stok sambal +1000 ml", Math.abs(sambalAfter - sambalBefore - 1000) < 0.001);
  check("stok cabai -400 gram", Math.abs(cabaiBefore - cabaiAfter - 400) < 0.001);
  check("HPP produksi > 0", (prodRes.data.order?.materialCost || 0) > 0, `cost=${prodRes.data.order?.materialCost}`);

  console.log("6. Penyusutan aset otomatis");
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  const nextPeriod = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const depRes = await api("/api/assets/depreciation", admin, "POST", { period: nextPeriod });
  check("penyusutan 200", depRes.status === 200, JSON.stringify(depRes.data).slice(0, 200));
  check("ada aset yang disusutkan", (depRes.data.count || 0) > 0, JSON.stringify(depRes.data));
  const depJournal = await prisma.journalEntry.findFirst({ where: { type: "DEPRECIATION", date: { gte: new Date(`${nextPeriod}-01T00:00:00`) } }, include: { lines: true } });
  check("jurnal penyusutan Dr beban / Cr akumulasi", !!depJournal && depJournal.lines.some((l) => toNum(l.debit) > 0) && depJournal.lines.some((l) => toNum(l.credit) > 0));

  console.log("7. Loyalitas: tukar poin → voucher");
  const nadia = await prisma.customer.findUniqueOrThrow({ where: { phone: "081210001001" } });
  const pointsBefore = nadia.points;
  const vRes = await api("/api/loyalty/vouchers", kasir, "POST", { customerId: nadia.id, name: "Smoke Voucher", discountType: "AMOUNT", value: 10000, pointsCost: 100 });
  check("terbit voucher 200", vRes.status === 200, JSON.stringify(vRes.data).slice(0, 200));
  const nadiaAfter = await prisma.customer.findUniqueOrThrow({ where: { id: nadia.id } });
  check("poin berkurang 100", nadiaAfter.points === pointsBefore - 100, `${pointsBefore} → ${nadiaAfter.points}`);

  console.log("8. Shift buka & tutup (admin di Kemang)");
  const openRes = await api("/api/pos/shifts", admin, "POST", { action: "open", branchId: kemang.id, openingCash: 500000 });
  check("buka shift 200", openRes.status === 200, JSON.stringify(openRes.data).slice(0, 200));
  const closeRes = await api("/api/pos/shifts", admin, "POST", { action: "close", branchId: kemang.id, closingCash: 500000, notes: "Smoke" });
  check("tutup shift 200", closeRes.status === 200, JSON.stringify(closeRes.data).slice(0, 200));
  check("selisih 0 (tanpa transaksi tunai)", closeRes.data.summary?.difference === 0, JSON.stringify(closeRes.data.summary));

  console.log("8b. Refund terkontrol (PIN manajer, jurnal balik, stok kembali, audit)");
  const noPinRefund = await api(`/api/orders/${order.id}/refund`, kasir, "POST", { reason: "Smoke tanpa PIN" });
  check("refund tanpa PIN ditolak", noPinRefund.status === 400, `status ${noPinRefund.status}`);
  const wrongPinRefund = await api(`/api/orders/${order.id}/refund`, kasir, "POST", { reason: "Smoke PIN salah", managerPin: "9999" });
  check("refund dengan PIN manajer salah ditolak (403)", wrongPinRefund.status === 403, `status ${wrongPinRefund.status}`);
  const kitchenRefund = await api(`/api/orders/${order.id}/refund`, dapur, "POST", { reason: "Smoke dapur", managerPin: "1111" });
  check("dapur tidak boleh melakukan refund (403)", kitchenRefund.status === 403, `status ${kitchenRefund.status}`);
  const stockBeforeRefund = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } }))!.qty;
  const refundRes = await api(`/api/orders/${order.id}/refund`, kasir, "POST", { reason: "Smoke salah input", managerPin: "1111", restock: true, method: "CASH" });
  check("refund dengan PIN manajer benar 200", refundRes.status === 200 && !!refundRes.data.refund?.refundNo, JSON.stringify(refundRes.data).slice(0, 200));
  const orderRefunded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  check("pesanan ditandai REFUNDED + CANCELLED", orderRefunded.paymentStatus === "REFUNDED" && orderRefunded.status === "CANCELLED" && toNum(orderRefunded.refundTotal) === toNum(order.total));
  check("refund tersimpan di tabel Refund", (await prisma.refund.count({ where: { orderId: order.id } })) === 1);
  const stockAfterRefund = (await prisma.stockBalance.findUnique({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } }))!.qty;
  check("stok biji kopi kembali 36 gram setelah refund", Math.abs(stockAfterRefund - stockBeforeRefund - 36) < 0.001, `${stockBeforeRefund} → ${stockAfterRefund}`);
  const refundJournal = await prisma.journalEntry.findFirst({ where: { refType: "REFUND", refId: order.id }, include: { lines: true } });
  const rDr = (refundJournal?.lines || []).reduce((s, l) => s + toNum(l.debit), 0);
  const rCr = (refundJournal?.lines || []).reduce((s, l) => s + toNum(l.credit), 0);
  check("jurnal balik refund seimbang & memuat pendapatan", !!refundJournal && Math.abs(rDr - rCr) < 0.01 && (refundJournal.lines || []).some((l) => toNum(l.debit) === toNum(order.total) - toNum(order.tax)), `Dr ${rDr} Cr ${rCr}`);
  check("audit log REFUND tercatat", (await prisma.auditLog.count({ where: { action: "REFUND", entityId: order.id } })) === 1);
  const doubleRefund = await api(`/api/orders/${order.id}/refund`, kasir, "POST", { reason: "Smoke ulang", managerPin: "1111" });
  check("refund kedua ditolak", doubleRefund.status === 400, `status ${doubleRefund.status}`);

  console.log("8c. Bayar sendiri di QR meja / kiosk (token publik)");
  const selfOrderRes = await api("/api/public/orders", "", "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "QR",
    customerName: "Smoke Self Pay",
    items: [{ menuItemId: menuSnack.id, qty: 1 }],
  });
  const selfOrder = selfOrderRes.data.order;
  check("pesanan publik mengembalikan payToken", selfOrderRes.status === 200 && typeof selfOrder?.payToken === "string" && selfOrder.payToken.length > 20);
  check("respons publik memuat info gateway", selfOrderRes.data.gateway && selfOrderRes.data.gateway.enabled === false);
  const badTokenPay = await api(`/api/public/orders/${selfOrder.id}/pay`, "", "POST", { token: "salah", method: "QRIS" });
  check("bayar mandiri dengan token salah ditolak 401", badTokenPay.status === 401, `status ${badTokenPay.status}`);
  const selfPay = await api(`/api/public/orders/${selfOrder.id}/pay`, "", "POST", { token: selfOrder.payToken, method: "QRIS" });
  check("bayar mandiri mode simulasi langsung lunas", selfPay.status === 200 && selfPay.data.paid === true, JSON.stringify(selfPay.data).slice(0, 200));
  const selfPaid = await prisma.order.findUniqueOrThrow({ where: { id: selfOrder.id } });
  check("pesanan mandiri PAID + jurnal", selfPaid.paymentStatus === "PAID" && (await prisma.journalEntry.count({ where: { refType: "ORDER", refId: selfOrder.id } })) === 1);
  const selfStatus = await api(`/api/public/orders/${selfOrder.id}/status?token=${selfOrder.payToken}`, "", "GET");
  check("status publik dengan token melaporkan lunas", selfStatus.status === 200 && selfStatus.data.paid === true);
  const selfPayAgain = await api(`/api/public/orders/${selfOrder.id}/pay`, "", "POST", { token: selfOrder.payToken, method: "QRIS" });
  check("bayar ulang pesanan yang sudah lunas ditolak", selfPayAgain.status === 400, `status ${selfPayAgain.status}`);

  console.log("8d. Webhook kanal delivery (GoFood/GrabFood/ShopeeFood)");
  const channelSecret = process.env.CHANNEL_WEBHOOK_SECRET || "imbs-channel-dev-secret";
  const extId = `SMOKE-${Date.now()}`;
  const channelPayload = { externalOrderId: extId, branchCode: "KMG", customerName: "Tamu GoFood", notes: "Smoke kanal", items: [{ sku: "KP-01", qty: 1 }] };
  const channelBody = JSON.stringify(channelPayload);
  const badSigChannel = await fetch(`${BASE}/api/webhooks/channels/GOFOOD`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-channel-signature": "salah" },
    body: channelBody,
  });
  check("webhook kanal dengan signature salah ditolak 401", badSigChannel.status === 401, `status ${badSigChannel.status}`);
  const goodSig = createHmac("sha256", channelSecret).update(channelBody).digest("hex");
  const goodChannel = await fetch(`${BASE}/api/webhooks/channels/GOFOOD`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-channel-signature": goodSig },
    body: channelBody,
  });
  const goodChannelData = await goodChannel.json().catch(() => ({}));
  check("webhook kanal valid membuat pesanan 200", goodChannel.status === 200 && !!goodChannelData.order?.id, JSON.stringify(goodChannelData).slice(0, 200));
  const channelOrder = await prisma.order.findUnique({ where: { id: goodChannelData.order?.id }, include: { payments: true } });
  check("pesanan kanal GOFOOD tercatat PAID", channelOrder?.channel === "GOFOOD" && channelOrder.paymentStatus === "PAID" && channelOrder.orderType === "DELIVERY");
  check("pesanan kanal punya jurnal penjualan", !!channelOrder && (await prisma.journalEntry.count({ where: { refType: "ORDER", refId: channelOrder.id } })) === 1);
  const dupChannel = await fetch(`${BASE}/api/webhooks/channels/GOFOOD`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-channel-signature": goodSig },
    body: channelBody,
  });
  const dupChannelData = await dupChannel.json().catch(() => ({}));
  check("webhook kanal ulang idempoten (pesanan sama)", dupChannel.status === 200 && dupChannelData.duplicate === true && dupChannelData.order?.id === goodChannelData.order?.id);
  const unknownChannel = await fetch(`${BASE}/api/webhooks/channels/TOKOPEDIA`, { method: "POST", body: "{}" });
  check("kanal tidak dikenal ditolak 404", unknownChannel.status === 404, `status ${unknownChannel.status}`);

  console.log("8e. Zona waktu WIB & tutup periode akuntansi");
  check("dateKey memakai WIB (18:30 UTC = hari berikutnya)", wibDateKey(new Date("2026-01-01T18:30:00Z")) === "2026-01-02", wibDateKey(new Date("2026-01-01T18:30:00Z")));
  check("dateKey WIB dini hari (17:30 UTC = hari yang sama)", wibDateKey(new Date("2026-01-01T17:30:00Z")) === "2026-01-02");
  const finance = await login("keuangan@imbs.id");
  await prisma.periodClosing.deleteMany({ where: { period: "2020-01" } });
  const closeOld = await api("/api/accounting/closing", finance, "POST", { period: "2020-01", scope: "ALL", notes: "Smoke" });
  check("tutup periode 2020-01 200", closeOld.status === 200, JSON.stringify(closeOld.data).slice(0, 200));
  const dupClose = await api("/api/accounting/closing", finance, "POST", { period: "2020-01", scope: "ALL" });
  check("tutup periode yang sama dua kali ditolak", dupClose.status === 400, `status ${dupClose.status}`);
  const lockedJournal = await api("/api/accounting/journals", finance, "POST", {
    branchId: kemang.id,
    memo: "Smoke jurnal periode terkunci",
    date: "2020-01-15T03:00:00.000Z",
    lines: [{ code: "1001", debit: 1000 }, { code: "4003", credit: 1000 }],
  });
  check("jurnal pada periode tertutup ditolak", lockedJournal.status === 400 && String(lockedJournal.data.error || "").includes("ditutup"), JSON.stringify(lockedJournal.data));
  const openJournal = await api("/api/accounting/journals", finance, "POST", {
    branchId: kemang.id,
    memo: "Smoke jurnal periode terbuka",
    lines: [{ code: "1001", debit: 1000 }, { code: "4003", credit: 1000 }],
  });
  check("jurnal manual periode terbuka diterima 200", openJournal.status === 200, JSON.stringify(openJournal.data).slice(0, 200));
  check("audit log tutup periode & jurnal manual tercatat", (await prisma.auditLog.count({ where: { action: { in: ["PERIOD_CLOSE", "JOURNAL_MANUAL"] } } })) >= 2);
  await prisma.periodClosing.deleteMany({ where: { period: "2020-01" } });

  console.log("8f. PWA, audit, margin menu, printer & CI");
  const manifestRes = await fetch(`${BASE}/manifest.webmanifest`);
  const manifestText = await manifestRes.text();
  check("manifest PWA tersedia", manifestRes.status === 200 && manifestText.includes("IMBS POS") && manifestText.includes("standalone"));
  const swRes = await fetch(`${BASE}/sw.js`);
  check("service worker tersedia", swRes.status === 200 && (await swRes.text()).includes("imbs-pos-shell"));
  const offlineRes = await fetch(`${BASE}/offline.html`);
  check("halaman offline tersedia", offlineRes.status === 200);
  const loginHtml = await (await fetch(`${BASE}/login`)).text();
  check("halaman login memuat manifest PWA", loginHtml.includes("manifest.webmanifest"));
  const auditPage = await fetch(`${BASE}/audit`, { headers: { cookie: admin }, redirect: "manual" });
  const auditHtml = await auditPage.text();
  check("halaman Jejak Audit untuk Super Admin 200", auditPage.status === 200 && auditHtml.includes("Jejak audit"));
  const auditKasir = await fetch(`${BASE}/audit`, { headers: { cookie: kasir }, redirect: "manual" });
  check("kasir ditolak dari halaman Jejak Audit", auditKasir.status === 307 || auditKasir.status === 302, `status ${auditKasir.status}`);
  const insightsRes = await fetch(`${BASE}/insights`, { headers: { cookie: admin }, redirect: "manual" });
  const insightsHtml = await insightsRes.text();
  check("halaman OLIN memuat margin menu dinamis", insightsRes.status === 200 && insightsHtml.includes("Margin menu") && insightsHtml.includes("HPP resep"));
  const accountingRes = await fetch(`${BASE}/accounting`, { headers: { cookie: finance }, redirect: "manual" });
  const accountingHtml = await accountingRes.text();
  check("halaman Akuntansi memuat Neraca & arus kas dan Tutup buku", accountingRes.status === 200 && accountingHtml.includes("Neraca") && accountingHtml.includes("Tutup buku"));
  const posRes = await fetch(`${BASE}/pos`, { headers: { cookie: kasir }, redirect: "manual" });
  const posHtml = await posRes.text();
  check(
    "halaman POS memuat tombol Hubungkan printer, Refund & pilihan lebar 48 kolom",
    posRes.status === 200 && posHtml.includes("Hubungkan printer") && posHtml.includes("Refund") && posHtml.includes("80 mm (48 kolom)") && posHtml.includes("58 mm (32 kolom)")
  );
  const kdsRes = await fetch(`${BASE}/kds`, { headers: { cookie: admin }, redirect: "manual" });
  const kdsHtml = await kdsRes.text();
  check(
    "halaman KDS memuat Cetak tiket, Hubungkan printer & pilihan lebar 48 kolom",
    kdsRes.status === 200 && kdsHtml.includes("Cetak tiket") && kdsHtml.includes("Hubungkan printer") &&
      kdsHtml.includes("80 mm (48 kolom)") && kdsHtml.includes("Semua item (checker)") && kdsHtml.includes("Makanan (dapur)") && kdsHtml.includes("Minuman (bar)")
  );
  check("workflow CI GitHub Actions ada", existsSync(".github/workflows/ci.yml"));

  console.log("8g. Decimal(18,2), pemeriksaan UI & printer");
  const moneyCols = await prisma.$queryRaw<{ column_name: string; data_type: string; numeric_precision: number; numeric_scale: number }[]>`
    SELECT column_name, data_type, numeric_precision, numeric_scale FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Order' AND column_name IN ('subtotal', 'tax', 'total', 'cogs')`;
  check(
    "kolom uang Order bertipe numeric(18,2)",
    moneyCols.length === 4 && moneyCols.every((c) => c.data_type === "numeric" && Number(c.numeric_precision) === 18 && Number(c.numeric_scale) === 2),
    JSON.stringify(moneyCols)
  );
  check("migrasi Decimal(18,2) ada", existsSync("prisma/migrations/20261225060000_money_decimal/migration.sql"));
  check("halaman audit memuat aksi Refund pesanan", auditHtml.includes("Refund pesanan") && auditHtml.includes("Tutup periode"), "aksi audit tidak tampil");
  const kioskHtml = await (await fetch(`${BASE}/kiosk`)).text();
  check("halaman kiosk memuat layar pesan mandiri", kioskHtml.includes("Kiosk pesan mandiri") && kioskHtml.includes("Sentuh menu, bayar di kasir."));
  const qrPageHtml = await (await fetch(`${BASE}/order/${kemang.id}/${tableK01.id}`)).text();
  check("halaman QR meja memuat layar pesan mandiri", qrPageHtml.includes("QR Order") && qrPageHtml.includes("Pilih menu favoritmu"));
  check(
    "pesan galat WebUSB berbahasa Indonesia",
    printerErrorMessage(new Error("Failed to execute 'requestDevice' on 'USB': Must be handling a user gesture to show a permission request.")).includes("Klik tombol printer") &&
      printerErrorMessage(new Error("No device selected.")) === "Pemilihan printer dibatalkan" &&
      printerErrorMessage(new Error("Access denied")) === "Akses printer ditolak. Periksa izin USB di browser." &&
      printerErrorMessage(new Error("Transfer USB gagal (stall)")).includes("Matikan lalu nyalakan ulang printer") &&
      printerErrorMessage(new Error("WebUSB hanya berjalan di HTTPS atau localhost. Buka aplikasi lewat HTTPS.")) ===
        "WebUSB hanya berjalan di HTTPS atau localhost. Buka aplikasi lewat HTTPS."
  );
  const receiptInput = {
    branchName: "IMBS Kemang",
    orderNo: "INV-SMOKE-1",
    dateText: "25 Des 2026 10.00",
    channelText: "Takeaway",
    items: [{ name: "Es Kopi × Susu", qty: 2, lineTotal: 50000 }],
    subtotal: 50000,
    discountTotal: 0,
    serviceCharge: 0,
    tax: 5500,
    total: 55500,
    payments: [{ label: "Tunai", amount: 60000 }],
    change: 4500,
  };
  const receiptBytes = buildReceiptEscPos(receiptInput);
  const receiptText = Buffer.from(receiptBytes).toString("latin1");
  const receipt48Text = Buffer.from(buildReceiptEscPos(receiptInput, 48)).toString("latin1");
  check(
    "byte ESC/POS struk lengkap (init, tengah, tebal, potong)",
    receiptBytes[0] === 0x1b && receiptBytes[1] === 0x40 &&
      receiptText.includes("\x1b\x61\x01") && receiptText.includes("\x1b\x45\x01") &&
      receiptText.includes("TOTAL") && receiptText.includes("Es Kopi  Susu") && !receiptBytes.includes(0xd7) &&
      receiptBytes.slice(-4).join(",") === "29,86,66,0" &&
      receiptBytes.includes(0x1d) && receiptBytes.includes(0x21),
    `${receiptBytes.length} bytes`
  );
  check(
    "struk 80 mm memakai 48 kolom",
    receipt48Text.split("\n").includes("-".repeat(48)) && !receipt48Text.split("\n").includes("-".repeat(32)) &&
      receipt48Text.includes("TOTAL") && receipt48Text.includes("55.500"),
    `${receipt48Text.length} chars`
  );
  const ticketBytes = buildKitchenTicketEscPos({
    branchName: "IMBS Kemang",
    orderNo: "INV-SMOKE-2",
    channelText: "Dine-in",
    tableName: "K01",
    customerName: "Budi",
    createdAtText: "25 Des 2026 10.05",
    items: [{ name: "Kopi Susu", qty: 1, notes: "Tanpa es", options: ["Less Sugar"] }],
    notes: "Prioritas",
  });
  const ticketText = Buffer.from(ticketBytes).toString("latin1");
  check(
    "byte ESC/POS tiket dapur memuat meja, opsi, catatan, potong",
    ticketText.includes("TIKET DAPUR") && ticketText.includes("INV-SMOKE-2") && ticketText.includes("K01") &&
      ticketText.includes("Isi: Less Sugar") && ticketText.includes("Catatan: Tanpa es") && ticketText.includes("CATATAN: Prioritas") &&
      ticketBytes.slice(-4).join(",") === "29,86,66,0",
    `${ticketBytes.length} bytes`
  );
  const mixedTicket = {
    branchName: "IMBS Kemang",
    orderNo: "INV-SMOKE-3",
    channelText: "Dine-in",
    tableName: "K02",
    createdAtText: "25 Des 2026 10.10",
    items: [
      { name: "Kopi Susu", qty: 1, station: "BAR" },
      { name: "Nasi Goreng", qty: 1, station: "KITCHEN" },
      { name: "Paket Kopi + Croissant", qty: 1, station: "BOTH" },
    ],
  };
  const food48 = buildTicketForTarget(mixedTicket, "FOOD", 48);
  const drink48 = buildTicketForTarget(mixedTicket, "DRINK", 48);
  const checkerBytes = buildTicketForTarget(mixedTicket, "CHECKER", 32);
  const foodText = food48 ? Buffer.from(food48).toString("latin1") : "";
  const drinkText = drink48 ? Buffer.from(drink48).toString("latin1") : "";
  const checkerText = checkerBytes ? Buffer.from(checkerBytes).toString("latin1") : "";
  check(
    "tiket dapur & bar 80 mm terpisah per stasiun (48 kolom)",
    !!food48 && !!drink48 &&
      foodText.split("\n").includes("-".repeat(48)) && drinkText.split("\n").includes("-".repeat(48)) &&
      foodText.includes("TIKET DAPUR") && foodText.includes("Nasi Goreng") && foodText.includes("Paket Kopi") && !foodText.includes("Kopi Susu") &&
      drinkText.includes("TIKET BAR") && drinkText.includes("Kopi Susu") && drinkText.includes("Paket Kopi") && !drinkText.includes("Nasi Goreng"),
    `${food48?.length || 0}/${drink48?.length || 0} bytes`
  );
  check(
    "tiket checker memuat semua item dengan kotak centang",
    !!checkerBytes && checkerText.includes("CEK PESANAN") && checkerText.includes("[ ] 1x Kopi Susu") &&
      checkerText.includes("[ ] 1x Nasi Goreng") && checkerText.includes("[ ] 1x Paket Kopi + Croissant"),
    `${checkerBytes?.length || 0} bytes`
  );
  const bill48 = buildBillEscPos(
    {
      branchName: "IMBS Kemang",
      orderNo: "INV-SMOKE-4",
      dateText: "25 Des 2026 10.15",
      tableText: "Meja K02",
      customerName: "Sari",
      items: [{ name: "Kopi Susu", qty: 1, lineTotal: 28000, options: ["Less Sugar"] }],
      subtotal: 28000,
      discountTotal: 0,
      serviceCharge: 1400,
      tax: 3234,
      total: 32634,
    },
    48
  );
  const bill48Text = Buffer.from(bill48).toString("latin1");
  check(
    "bill pelanggan 80 mm memakai 48 kolom",
    bill48Text.split("\n").includes("-".repeat(48)) && bill48Text.includes("BILL") && bill48Text.includes("TOTAL") &&
      bill48Text.includes("32.634") && bill48Text.includes("Isi: Less Sugar") && bill48.slice(-4).join(",") === "29,86,66,0",
    `${bill48.length} bytes`
  );

  console.log("9. Halaman utama merespons 200");
  for (const path of ["/dashboard", "/pos", "/kds", "/reservations", "/loyalty", "/insights", "/inventory", "/purchasing", "/production", "/b2b", "/finance", "/accounting", "/assets", "/settings"]) {
    const res = await fetch(`${BASE}${path}`, { headers: { cookie: admin }, redirect: "manual" });
    check(`GET ${path}`, res.status === 200, `status ${res.status}`);
  }
  for (const path of [`/order/${kemang.id}/${tableK01.id}`, `/kiosk`, "/pos/display"]) {
    const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
    check(`GET ${path} (publik)`, res.status === 200, `status ${res.status}`);
  }
  // RBAC: kasir tidak boleh buka halaman finance
  const rbac = await fetch(`${BASE}/finance`, { headers: { cookie: kasir }, redirect: "manual" });
  check("kasir ditolak dari /finance (redirect)", rbac.status === 307 || rbac.status === 302, `status ${rbac.status}`);
  const hdr = await fetch(`${BASE}/login`);
  check("header keamanan nosniff terpasang", hdr.headers.get("x-content-type-options") === "nosniff");

  console.log("10. Batas percobaan login (anti brute force PIN)");
  let lastStatus = 0;
  for (let i = 0; i < 9; i++) {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "ratelimit-smoke@imbs.id", password: "salah" }),
    });
    lastStatus = r.status;
  }
  check("login dibatasi setelah 8 percobaan gagal (429)", lastStatus === 429, `status ${lastStatus}`);

  console.log("11. Void tagihan belum bayar: PIN manajer, stok kembali, audit, kedaluwarsa otomatis");
  const voidOrderRes = await api("/api/public/orders", "", "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "QR",
    customerName: "Smoke Void",
    items: [{ menuItemId: menuKopi.id, qty: 1 }],
  });
  const voidTarget = voidOrderRes.data.order;
  check("pesanan QR untuk void dibuat", voidOrderRes.status === 200 && !!voidTarget?.id, JSON.stringify(voidOrderRes.data).slice(0, 200));
  const beansAfterVoidCreate = (await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } })).qty;
  const createdFull = await prisma.order.findUniqueOrThrow({ where: { id: voidTarget.id } });
  check("tagihan belum bayar punya expireAt", !!createdFull.expireAt && createdFull.expireAt.getTime() > Date.now());
  const voidNoReason = await api(`/api/orders/${voidTarget.id}/void`, kasir, "POST", { reason: "", managerPin: "1111" });
  check("void tanpa alasan ditolak", voidNoReason.status === 400, `status ${voidNoReason.status}`);
  const voidWrongPin = await api(`/api/orders/${voidTarget.id}/void`, kasir, "POST", { reason: "Smoke salah", managerPin: "9999" });
  check("void dengan PIN salah ditolak (403)", voidWrongPin.status === 403, `status ${voidWrongPin.status}`);
  const patchCancelNoPin = await api(`/api/orders/${voidTarget.id}`, kasir, "PATCH", { status: "CANCELLED" });
  check("batal lewat PATCH tanpa PIN/alasan ditolak", patchCancelNoPin.status === 400, `status ${patchCancelNoPin.status}`);
  const voidRes = await api(`/api/orders/${voidTarget.id}/void`, kasir, "POST", { reason: "Smoke tamu batal", managerPin: "1111" });
  check("void dengan PIN manajer berhasil", voidRes.status === 200 && voidRes.data.order?.status === "CANCELLED", JSON.stringify(voidRes.data).slice(0, 200));
  const voided = await prisma.order.findUniqueOrThrow({ where: { id: voidTarget.id } });
  check("alasan & waktu void tersimpan", voided.voidReason === "Smoke tamu batal" && !!voided.voidedAt && voided.expireAt === null);
  const beansAfterVoid = (await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } })).qty;
  check("stok biji kopi kembali setelah void", Math.abs(beansAfterVoid - beansAfterVoidCreate - 18) < 0.001, `${beansAfterVoidCreate} → ${beansAfterVoid}`);
  check("audit ORDER_VOID tercatat", (await prisma.auditLog.count({ where: { action: "ORDER_VOID", entityId: voidTarget.id } })) === 1);
  const voidTwice = await api(`/api/orders/${voidTarget.id}/void`, kasir, "POST", { reason: "Smoke ulang", managerPin: "1111" });
  check("void kedua ditolak", voidTwice.status === 400, `status ${voidTwice.status}`);
  const expOrderRes = await api("/api/public/orders", "", "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "QR",
    customerName: "Smoke Expire",
    items: [{ menuItemId: menuKopi.id, qty: 1 }],
  });
  const expTarget = expOrderRes.data.order;
  await prisma.order.update({ where: { id: expTarget.id }, data: { expireAt: new Date(Date.now() - 60_000) } });
  const expJob = await api("/api/jobs/expire-orders", admin, "POST", {});
  check("job kedaluwarsa berjalan", expJob.status === 200 && expJob.data.expired >= 1, JSON.stringify(expJob.data).slice(0, 200));
  const expiredOrder = await prisma.order.findUniqueOrThrow({ where: { id: expTarget.id } });
  check("tagihan kedaluwarsa dibatalkan otomatis", expiredOrder.status === "CANCELLED" && (expiredOrder.voidReason || "").includes("Kedaluwarsa") && (await prisma.auditLog.count({ where: { action: "ORDER_AUTO_VOID", entityId: expTarget.id } })) === 1);
  const expJobNoAuth = await api("/api/jobs/expire-orders", "", "POST", {});
  check("job kedaluwarsa tanpa sesi/rahasia ditolak (401)", expJobNoAuth.status === 401, `status ${expJobNoAuth.status}`);

  console.log("12. Rekap shift X/Z: refund tunai, kas keluar, setoran, per metode, serah terima");
  const shiftOpen = await api("/api/pos/shifts", admin, "POST", { action: "open", branchId: kemang.id, openingCash: 100000, terminal: "POS-SMOKE" });
  check("buka shift dengan terminal 200", shiftOpen.status === 200 && shiftOpen.data.shift?.terminal === "POS-SMOKE", JSON.stringify(shiftOpen.data).slice(0, 200));
  const shiftOrder = await api("/api/pos/orders", admin, "POST", {
    branchId: kemang.id,
    channel: "TAKEAWAY",
    items: [{ menuItemId: menuKopi.id, qty: 2 }],
    payments: [{ method: "CASH", amount: 100000 }],
    idempotencyKey: `smoke-shift-${Date.now()}`,
  });
  check("transaksi tunai untuk shift dibuat", shiftOrder.status === 200 && !!shiftOrder.data.order?.id, JSON.stringify(shiftOrder.data).slice(0, 200));
  const petty = await api("/api/pos/shifts", admin, "POST", { action: "cash-move", branchId: kemang.id, kind: "OUT", amount: 10000, note: "Smoke beli es" });
  check("kas keluar kecil shift tercatat", petty.status === 200 && !!petty.data.transaction?.trxNo, JSON.stringify(petty.data).slice(0, 200));
  const depositRes = await api("/api/pos/shifts", admin, "POST", { action: "deposit", branchId: kemang.id, amount: 50000, note: "Smoke setoran" });
  check("setoran kas shift tercatat", depositRes.status === 200 && depositRes.data.transaction?.category === "SETORAN_SHIFT");
  const xReport = await api(`/api/pos/shifts/report?branchId=${kemang.id}&shiftId=${shiftOpen.data.shift.id}`, admin, "GET");
  const xr = xReport.data.report;
  check("laporan X memuat penjualan tunai 62.160", xReport.status === 200 && xr?.title === "X" && xr?.cashSales === 62160, JSON.stringify(xr)?.slice(0, 200));
  check("laporan X mengurangi kas keluar 10.000 & setoran 50.000", xr?.cashOut === 60000 && xr?.expectedCash === 102160, `out=${xr?.cashOut} expected=${xr?.expectedCash}`);
  check("laporan X memuat rincian per metode & diskon", xr?.payments?.some((p: { method: string; amount: number }) => p.method === "CASH" && p.amount === 62160) && typeof xr?.discounts === "number");
  const xBytes = buildShiftReportEscPos({
    title: "X",
    branchName: "IMBS Kemang",
    userName: "Rani",
    openedAtText: "25 Des 2026 10.00",
    printedAtText: "25 Des 2026 12.00",
    openingCash: 100000,
    salesTotal: 62160,
    paidOrders: 1,
    discounts: 0,
    serviceCharge: 0,
    tax: 6160,
    voids: 0,
    voidTotal: 0,
    cashSales: 62160,
    cashRefunds: 0,
    cashIn: 0,
    cashOut: 60000,
    expectedCash: 102160,
    payments: [{ label: "Tunai", amount: 62160, count: 1 }],
  });
  const xText = Buffer.from(xBytes).toString("latin1");
  check("builder ESC/POS laporan X", xText.includes("LAPORAN X SHIFT") && xText.includes("KAS SEHARUSNYA") && xText.includes("102.160") && xBytes.slice(-4).join(",") === "29,86,66,0");
  const closeShift = await api("/api/pos/shifts", admin, "POST", { action: "close", branchId: kemang.id, closingCash: 102160 });
  check("tutup shift cocok laci: selisih 0", closeShift.status === 200 && closeShift.data.summary?.difference === 0 && closeShift.data.report?.title === "Z", JSON.stringify(closeShift.data.summary));
  const zReport = await api(`/api/pos/shifts/report?branchId=${kemang.id}&shiftId=${shiftOpen.data.shift.id}`, admin, "GET");
  check("laporan Z tersimpan setelah tutup", zReport.status === 200 && zReport.data.report?.title === "Z" && zReport.data.report?.closingCash === 102160);
  const kasirTarget = await prisma.user.findUniqueOrThrow({ where: { email: "kasir.kemang@imbs.id" } });
  await prisma.shift.updateMany({ where: { branchId: kemang.id, userId: kasirTarget.id, status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });
  const handoverOpen = await api("/api/pos/shifts", admin, "POST", { action: "open", branchId: kemang.id, openingCash: 200000, terminal: "POS-HANDOVER" });
  const handover = await api("/api/pos/shifts", admin, "POST", { action: "handover", branchId: kemang.id, targetUserId: kasirTarget.id, closingCash: 200000 });
  check("serah terima shift membuka shift kasir tujuan", handoverOpen.status === 200 && handover.status === 200 && handover.data.next?.userId === kasirTarget.id && handover.data.next?.openingCash === 200000 && handover.data.next?.handoverFromId === handoverOpen.data.shift.id, JSON.stringify(handover.data).slice(0, 200));
  const handoverClosed = await prisma.shift.findUniqueOrThrow({ where: { id: handoverOpen.data.shift.id } });
  check("shift asal ditutup saat serah terima", handoverClosed.status === "CLOSED" && (await prisma.auditLog.count({ where: { action: "SHIFT_HANDOVER", entityId: handoverClosed.id } })) === 1);

  console.log("13. Persetujuan manajer sekali pakai, batas percobaan PIN, dan audit aksi sensitif");
  const apOrderRes = await api("/api/public/orders", "", "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "QR",
    customerName: "Smoke Approval",
    items: [{ menuItemId: menuKopi.id, qty: 1 }],
  });
  const apOrder = apOrderRes.data.order;
  const tokenRes = await api("/api/approvals", kasir, "POST", { managerPin: "1111", purpose: "VOID", entityId: apOrder.id });
  check("token persetujuan sekali pakai terbit", tokenRes.status === 200 && typeof tokenRes.data.approvalToken === "string" && tokenRes.data.approver?.role === "SUPER_ADMIN", JSON.stringify(tokenRes.data).slice(0, 200));
  const wrongBranchApproval = await api("/api/approvals", admin, "POST", { managerPin: "2222", purpose: "STOCK_ADJUST", branchId: senopati.id });
  check("PIN Admin POS cabang lain ditolak untuk cabang ini (403)", wrongBranchApproval.status === 403, `status ${wrongBranchApproval.status}`);
  check("percobaan PIN salah tercatat di audit", (await prisma.auditLog.count({ where: { action: "APPROVAL_FAILED" } })) >= 1);
  const voidWithToken = await api(`/api/orders/${apOrder.id}/void`, kasir, "POST", { reason: "Smoke token", approvalToken: tokenRes.data.approvalToken });
  check("void dengan token persetujuan berhasil", voidWithToken.status === 200 && voidWithToken.data.order?.status === "CANCELLED", JSON.stringify(voidWithToken.data).slice(0, 200));
  const apOrder2Res = await api("/api/public/orders", "", "POST", {
    branchId: kemang.id,
    tableId: tableK01.id,
    channel: "QR",
    customerName: "Smoke Reuse",
    items: [{ menuItemId: menuKopi.id, qty: 1 }],
  });
  const apOrder2 = apOrder2Res.data.order;
  const reuseToken = await api(`/api/orders/${apOrder2.id}/void`, kasir, "POST", { reason: "Smoke pakai ulang", approvalToken: tokenRes.data.approvalToken });
  check("token yang sama ditolak saat dipakai ulang (403)", reuseToken.status === 403, `status ${reuseToken.status}`);
  const expiredTok = `expired-${Date.now()}`;
  await prisma.approvalToken.create({
    data: {
      token: expiredTok,
      purpose: "VOID",
      entityId: apOrder2.id,
      branchId: kemang.id,
      approverId: "smoke",
      approverName: "Smoke",
      approverEmail: "smoke@imbs.id",
      approverRole: "SUPER_ADMIN",
      expiresAt: new Date(Date.now() - 1000),
    },
  });
  const expiredRes = await api(`/api/orders/${apOrder2.id}/void`, kasir, "POST", { reason: "Smoke kedaluwarsa", approvalToken: expiredTok });
  check("token kedaluwarsa ditolak (403)", expiredRes.status === 403, `status ${expiredRes.status}`);
  const directPinVoid = await api(`/api/orders/${apOrder2.id}/void`, kasir, "POST", { reason: "Smoke PIN langsung", managerPin: "1111" });
  check("void dengan PIN langsung tetap didukung", directPinVoid.status === 200, `status ${directPinVoid.status}`);
  const beansNow = (await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_branchId: { itemId: beans.id, branchId: kemang.id } } })).qty;
  const adjAudit = await api("/api/inventory/adjustments", admin, "POST", {
    branchId: kemang.id,
    reason: "STOCK_OPNAME",
    notes: "Smoke audit stok",
    items: [{ itemId: beans.id, countedQty: beansNow }],
  });
  check("opname stok dibuat & tercatat di audit", adjAudit.status === 200 && (await prisma.auditLog.count({ where: { action: "STOCK_ADJUST", entityId: adjAudit.data.adjustment?.id } })) === 1);
  check("audit penerimaan barang & produksi tersedia", (await prisma.auditLog.count({ where: { action: "GOODS_RECEIPT" } })) >= 1 && (await prisma.auditLog.count({ where: { action: "PRODUCTION_RUN" } })) >= 1);
  const auditShiftOpen = await api("/api/pos/shifts", admin, "POST", { action: "open", branchId: kemang.id, openingCash: 0, terminal: "POS-AUDIT" });
  const discOrder = await api("/api/pos/orders", admin, "POST", {
    branchId: kemang.id,
    channel: "TAKEAWAY",
    items: [{ menuItemId: menuKopi.id, qty: 1 }],
    manualDiscount: 5000,
    payments: [{ method: "CASH", amount: 100000 }],
    idempotencyKey: `smoke-disc-${Date.now()}`,
  });
  check("pesanan dengan diskon manual dibuat", discOrder.status === 200 && discOrder.data.order?.discountTotal >= 5000, JSON.stringify(discOrder.data).slice(0, 200));
  const discAudit = await prisma.auditLog.findFirst({ where: { action: "MANUAL_DISCOUNT", entityId: discOrder.data.order?.id } });
  check("diskon manual tercatat di audit", !!discAudit && JSON.parse(discAudit.detail || "{}").manualDiscount === 5000);
  if (auditShiftOpen.status === 200) {
    const auditReport = await api(`/api/pos/shifts/report?branchId=${kemang.id}&shiftId=${auditShiftOpen.data.shift.id}`, admin, "GET");
    await api("/api/pos/shifts", admin, "POST", { action: "close", branchId: kemang.id, closingCash: auditReport.data.report?.expectedCash || 0 });
  }
  let lastPinStatus = 0;
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${BASE}/api/approvals`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: gudang, "x-forwarded-for": "203.0.113.77" },
      body: JSON.stringify({ managerPin: "9999", purpose: "STOCK_ADJUST", branchId: ck.id }),
    });
    lastPinStatus = r.status;
  }
  check("PIN manajer dikunci sementara setelah 5 percobaan salah (429)", lastPinStatus === 429, `status ${lastPinStatus}`);
  const lockedEvenNewIp = await fetch(`${BASE}/api/approvals`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: gudang, "x-forwarded-for": "203.0.113.78" },
    body: JSON.stringify({ managerPin: "1111", purpose: "STOCK_ADJUST", branchId: ck.id }),
  });
  check("kunci PIN berlaku per pengguna walau IP berganti", lockedEvenNewIp.status === 429, `status ${lockedEvenNewIp.status}`);

  console.log("14. Refund sebagian & job rekonsiliasi pembayaran");
  const partialOrderId = shiftOrder.data.order?.id as string | undefined;
  const partialRes = partialOrderId ? await api(`/api/orders/${partialOrderId}/refund`, admin, "POST", { reason: "Smoke refund sebagian", amount: 10000, method: "CASH", managerPin: "1111", restock: true }) : { status: 0, data: {} as Record<string, unknown> };
  check("refund sebagian tunai 200 & sisa tercatat", partialRes.status === 200 && partialRes.data.fullyRefunded === false && partialRes.data.remaining === 52160, JSON.stringify(partialRes.data).slice(0, 200));
  const partialRow = partialOrderId ? await prisma.order.findUniqueOrThrow({ where: { id: partialOrderId } }) : null;
  check("refund sebagian tidak mengubah status lunas & stok tidak kembali", !!partialRow && partialRow.paymentStatus === "PAID" && toNum(partialRow.refundTotal) === 10000 && (await prisma.refund.findFirst({ where: { orderId: partialOrderId } }))?.restock === false);
  const partialJournal = partialOrderId ? await prisma.journalEntry.findFirst({ where: { refType: "REFUND", refId: partialOrderId }, include: { lines: true } }) : null;
  check("jurnal refund sebagian seimbang", !!partialJournal && Math.abs((partialJournal.lines || []).reduce((s, l) => s + toNum(l.debit), 0) - (partialJournal.lines || []).reduce((s, l) => s + toNum(l.credit), 0)) < 0.01);
  const overPartial = partialOrderId ? await api(`/api/orders/${partialOrderId}/refund`, admin, "POST", { reason: "Smoke lebih", amount: 999999, managerPin: "1111" }) : { status: 0 };
  check("refund melebihi sisa ditolak", overPartial.status === 400, `status ${overPartial.status}`);
  const finishRefund = partialOrderId ? await api(`/api/orders/${partialOrderId}/refund`, admin, "POST", { reason: "Smoke lunasi refund", managerPin: "1111" }) : { status: 0, data: {} as Record<string, unknown> };
  const finishedRow = partialOrderId ? await prisma.order.findUniqueOrThrow({ where: { id: partialOrderId } }) : null;
  check("refund sisa melunasi refund penuh", finishRefund.status === 200 && finishRefund.data.fullyRefunded === true && !!finishedRow && finishedRow.paymentStatus === "REFUNDED" && toNum(finishedRow.refundTotal) === 62160);
  const reconcileJob = await api("/api/jobs/reconcile", admin, "POST", {});
  check("job rekonsiliasi berjalan tanpa gateway aktif", reconcileJob.status === 200 && reconcileJob.data.gatewayEnabled === false, JSON.stringify(reconcileJob.data));
  const reconcileList = await api(`/api/payments/reconcile?branchId=${kemang.id}`, admin, "GET");
  check("daftar rekonsiliasi 200", reconcileList.status === 200 && !!reconcileList.data.summary);
  const reconcileKasir = await api("/api/payments/reconcile", kasir, "GET");
  check("kasir ditolak dari rekonsiliasi (403)", reconcileKasir.status === 403, `status ${reconcileKasir.status}`);
  const financeHtml = await (await fetch(`${BASE}/finance`, { headers: { cookie: admin } })).text();
  check("halaman keuangan memuat panel rekonsiliasi", financeHtml.includes("Rekonsiliasi pembayaran Midtrans"));

  console.log(`\nSelesai: ${passed} lolos, ${failed} gagal`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
