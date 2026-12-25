import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "crypto";
import { createOrderCore } from "../src/lib/orders";
import type { Station } from "../src/lib/escpos";
import { postJournal } from "../src/lib/accounting";
import { moveStock, runProduction } from "../src/lib/inventory";
import { periodKey, roundRp, toNum } from "../src/lib/money";

const prisma = new PrismaClient();

function hash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

function daysAgo(n: number, hour = 10, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function rand<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

async function main() {
  console.log("Reset database…");
  // Hapus berurutan dari anak ke induk
  await prisma.journalLine.deleteMany();
  await prisma.journalEntry.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.shift.deleteMany();
  await prisma.assetDepreciation.deleteMany();
  await prisma.assetMaintenance.deleteMany();
  await prisma.fixedAsset.deleteMany();
  await prisma.budget.deleteMany();
  await prisma.cashTransaction.deleteMany();
  await prisma.materialSaleItem.deleteMany();
  await prisma.materialSale.deleteMany();
  await prisma.productionOrder.deleteMany();
  await prisma.supplierPayment.deleteMany();
  await prisma.goodsReceiptItem.deleteMany();
  await prisma.goodsReceipt.deleteMany();
  await prisma.purchaseOrderItem.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.stockAdjustmentItem.deleteMany();
  await prisma.stockAdjustment.deleteMany();
  await prisma.stockTransferItem.deleteMany();
  await prisma.stockTransfer.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.stockBalance.deleteMany();
  await prisma.bomLine.deleteMany();
  await prisma.bom.deleteMany();
  await prisma.stockItem.deleteMany();
  await prisma.voucher.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.promotion.deleteMany();
  await prisma.packageOption.deleteMany();
  await prisma.packageGroup.deleteMany();
  await prisma.branchMenuItem.deleteMany();
  await prisma.menuItem.deleteMany();
  await prisma.category.deleteMany();
  await prisma.account.deleteMany();
  await prisma.diningTable.deleteMany();
  await prisma.user.deleteMany();
  await prisma.branch.deleteMany();

  // ───────────── Cabang ─────────────
  const kemang = await prisma.branch.create({
    data: { code: "KMG", name: "IMBS Kemang", type: "OUTLET", address: "Jl. Kemang Raya No. 12, Jakarta Selatan", phone: "021-555-0101", taxRate: 11, serviceRate: 5 },
  });
  const senopati = await prisma.branch.create({
    data: { code: "SNP", name: "IMBS Senopati", type: "OUTLET", address: "Jl. Senopati No. 45, Jakarta Selatan", phone: "021-555-0102", taxRate: 11, serviceRate: 5 },
  });
  const ck = await prisma.branch.create({
    data: { code: "CK", name: "Central Kitchen", type: "CENTRAL_KITCHEN", address: "Jl. Raya Pasar Minggu No. 88, Jakarta Selatan", phone: "021-555-0103", taxRate: 0, serviceRate: 0 },
  });
  const branches = [kemang, senopati, ck];

  // ───────────── Pengguna ─────────────
  const pass = hash("demo1234");
  const users = await Promise.all([
    prisma.user.create({ data: { name: "Rani Pratama", email: "admin@imbs.id", pin: "1111", passwordHash: pass, role: "SUPER_ADMIN" } }),
    prisma.user.create({ data: { name: "Dimas Anggara", email: "adminpos@imbs.id", pin: "2222", passwordHash: pass, role: "ADMIN_POS", branchId: kemang.id } }),
    prisma.user.create({ data: { name: "Sari Lestari", email: "kasir.kemang@imbs.id", pin: "3333", passwordHash: pass, role: "KASIR", branchId: kemang.id } }),
    prisma.user.create({ data: { name: "Bima Saputra", email: "kasir.senopati@imbs.id", pin: "4444", passwordHash: pass, role: "KASIR", branchId: senopati.id } }),
    prisma.user.create({ data: { name: "Yoga Pratama", email: "dapur@imbs.id", pin: "5555", passwordHash: pass, role: "KITCHEN", branchId: kemang.id } }),
    prisma.user.create({ data: { name: "Hendra Wijaya", email: "gudang@imbs.id", pin: "6666", passwordHash: pass, role: "GUDANG", branchId: ck.id } }),
    prisma.user.create({ data: { name: "Maya Putri", email: "keuangan@imbs.id", pin: "7777", passwordHash: pass, role: "FINANCE" } }),
  ]);
  const [superAdmin, adminPos, kasirKmg, kasirSnp, chef, gudang] = users;

  // ───────────── Akun COA ─────────────
  const coa: [string, string, string, boolean?][] = [
    ["1001", "Kas", "ASSET", true],
    ["1002", "Bank", "ASSET", true],
    ["1010", "Persediaan Bahan Baku", "ASSET"],
    ["1200", "Peralatan & Mesin", "ASSET"],
    ["1210", "Akumulasi Penyusutan", "ASSET"],
    ["2001", "Utang Usaha", "LIABILITY"],
    ["2101", "PPN Keluaran", "LIABILITY"],
    ["3001", "Modal Disetor", "EQUITY"],
    ["3101", "Laba Ditahan", "EQUITY"],
    ["4001", "Pendapatan Penjualan", "REVENUE"],
    ["4002", "Pendapatan B2B", "REVENUE"],
    ["4003", "Pendapatan Lain-lain", "REVENUE"],
    ["5001", "HPP Bahan Baku", "COGS"],
    ["6101", "Beban Operasional", "EXPENSE"],
    ["6102", "Beban Penyusutan", "EXPENSE"],
    ["6103", "Beban Pemeliharaan", "EXPENSE"],
  ];
  for (const [code, name, type, isCash] of coa) {
    await prisma.account.create({ data: { code, name, type, isCash: isCash || false } });
  }

  // ───────────── Meja ─────────────
  const kemangTables = await Promise.all([
    { code: "K01", name: "Kemang 01", capacity: 2, area: "Indoor" },
    { code: "K02", name: "Kemang 02", capacity: 4, area: "Indoor" },
    { code: "K03", name: "Kemang 03", capacity: 4, area: "Indoor" },
    { code: "K04", name: "Kemang 04", capacity: 6, area: "Indoor" },
    { code: "K05", name: "Terrace 1", capacity: 4, area: "Outdoor" },
    { code: "K06", name: "Terrace 2", capacity: 4, area: "Outdoor" },
    { code: "K07", name: "VIP 1", capacity: 8, area: "VIP" },
    { code: "K08", name: "Bar 01", capacity: 2, area: "Bar" },
  ].map((t) => prisma.diningTable.create({ data: { ...t, branchId: kemang.id } })));

  await Promise.all([
    { code: "S01", name: "Senopati 01", capacity: 2, area: "Indoor" },
    { code: "S02", name: "Senopati 02", capacity: 4, area: "Indoor" },
    { code: "S03", name: "Senopati 03", capacity: 4, area: "Indoor" },
    { code: "S04", name: "Senopati 04", capacity: 6, area: "Indoor" },
    { code: "S05", name: "Garden 1", capacity: 4, area: "Outdoor" },
    { code: "S06", name: "Garden 2", capacity: 6, area: "Outdoor" },
  ].map((t) => prisma.diningTable.create({ data: { ...t, branchId: senopati.id } })));

  // ───────────── Kategori & Menu ─────────────
  const catKopi = await prisma.category.create({ data: { name: "Kopi", sortOrder: 1 } });
  const catNon = await prisma.category.create({ data: { name: "Non-Kopi", sortOrder: 2 } });
  const catMakan = await prisma.category.create({ data: { name: "Makanan", sortOrder: 3 } });
  const catSnack = await prisma.category.create({ data: { name: "Snack", sortOrder: 4 } });
  const catPaket = await prisma.category.create({ data: { name: "Paket", sortOrder: 5 } });

  type MenuSeed = { sku: string; name: string; price: number; categoryId: string; icon: string; color: string; desc: string; station: Station; isPackage?: boolean; dailyStockLimit?: number };
  const menuSeeds: MenuSeed[] = [
    { sku: "KP-01", name: "Kopi Susu Gula Aren", price: 28000, categoryId: catKopi.id, icon: "coffee", color: "#342C76", desc: "Espresso, susu segar, gula aren", station: "BAR" },
    { sku: "KP-02", name: "Americano", price: 24000, categoryId: catKopi.id, icon: "coffee", color: "#7F764D", desc: "Double shot espresso, es batu", station: "BAR" },
    { sku: "KP-03", name: "Cappuccino", price: 32000, categoryId: catKopi.id, icon: "coffee", color: "#C4C0DB", desc: "Espresso, susu steamed, busa", station: "BAR" },
    { sku: "NP-01", name: "Matcha Latte", price: 34000, categoryId: catNon.id, icon: "leaf", color: "#7F764D", desc: "Matcha Jepang, susu segar", station: "BAR" },
    { sku: "NP-02", name: "Cokelat Dingin", price: 30000, categoryId: catNon.id, icon: "cup", color: "#7F764D", desc: "Cokelat pekat, susu segar", station: "BAR" },
    { sku: "NP-03", name: "Es Teh Leci", price: 22000, categoryId: catNon.id, icon: "cup", color: "#C4C0DB", desc: "Teh hitam, sirup leci", station: "BAR" },
    { sku: "MK-01", name: "Nasi Goreng Kampung", price: 45000, categoryId: catMakan.id, icon: "bowl", color: "#342C76", desc: "Nasi goreng, ayam suwir, cabai", station: "KITCHEN" },
    { sku: "MK-02", name: "Mie Goreng Jawa", price: 42000, categoryId: catMakan.id, icon: "bowl", color: "#7F764D", desc: "Mie kuning, ayam, bumbu jawa", station: "KITCHEN" },
    { sku: "MK-03", name: "Ayam Geprek Sambal Matah", price: 38000, categoryId: catMakan.id, icon: "flame", color: "#E5D915", desc: "Ayam crispy, sambal geprek, nasi", station: "KITCHEN" },
    { sku: "MK-04", name: "Rice Bowl Ayam Teriyaki", price: 40000, categoryId: catMakan.id, icon: "bowl", color: "#C4C0DB", desc: "Ayam teriyaki, nasi, saus", station: "KITCHEN" },
    { sku: "SN-01", name: "Kentang Goreng", price: 25000, categoryId: catSnack.id, icon: "cookie", color: "#E5D915", desc: "Kentang goreng, saus", station: "KITCHEN" },
    { sku: "SN-02", name: "Croissant Butter", price: 28000, categoryId: catSnack.id, icon: "cookie", color: "#7F764D", desc: "Croissant mentega, dipanggang", station: "KITCHEN", dailyStockLimit: 15 },
    { sku: "SN-03", name: "Pisang Goreng Keju", price: 27000, categoryId: catSnack.id, icon: "cookie", color: "#E5D915", desc: "Pisang, keju, susu kental manis", station: "KITCHEN", dailyStockLimit: 12 },
    { sku: "PK-01", name: "Paket Kopi + Croissant", price: 48000, categoryId: catPaket.id, icon: "package", color: "#342C76", desc: "Pilih satu kopi + croissant butter", station: "BOTH", isPackage: true },
    { sku: "PK-02", name: "Paket Hemat Makan + Minum", price: 55000, categoryId: catPaket.id, icon: "package", color: "#342C76", desc: "Pilih makanan + es teh leci", station: "BOTH", isPackage: true },
  ];
  const menus: Record<string, { id: string; price: unknown; name: string }> = {};
  for (const m of menuSeeds) {
    const created = await prisma.menuItem.create({
      data: { sku: m.sku, name: m.name, description: m.desc, price: m.price, categoryId: m.categoryId, station: m.station, icon: m.icon, color: m.color, isPackage: !!m.isPackage, dailyStockLimit: m.dailyStockLimit ?? null },
    });
    menus[m.sku] = created;
  }

  // Grup paket
  const groupKopi = await prisma.packageGroup.create({ data: { menuItemId: menus["PK-01"].id, name: "Pilih Kopi", minSelect: 1, maxSelect: 1 } });
  for (const sku of ["KP-01", "KP-02", "KP-03"]) {
    await prisma.packageOption.create({ data: { groupId: groupKopi.id, componentId: menus[sku].id, extraPrice: 0 } });
  }
  const groupMakan = await prisma.packageGroup.create({ data: { menuItemId: menus["PK-02"].id, name: "Pilih Makanan", minSelect: 1, maxSelect: 1 } });
  for (const sku of ["MK-01", "MK-02", "MK-03"]) {
    await prisma.packageOption.create({ data: { groupId: groupMakan.id, componentId: menus[sku].id, extraPrice: 0 } });
  }
  const groupMinum = await prisma.packageGroup.create({ data: { menuItemId: menus["PK-02"].id, name: "Pilih Minuman", minSelect: 1, maxSelect: 1 } });
  await prisma.packageOption.create({ data: { groupId: groupMinum.id, componentId: menus["NP-03"].id, extraPrice: 0 } });

  // Harga khusus cabang (Senopati +2000 untuk kopi signature) & ketersediaan
  await prisma.branchMenuItem.create({ data: { branchId: senopati.id, menuItemId: menus["KP-01"].id, price: 30000, isAvailable: true } });

  // ───────────── Persediaan (bahan baku) ─────────────
  type StockSeed = { sku: string; name: string; unit: string; cost: number; min: number; base: number; category?: string };
  const stockSeeds: StockSeed[] = [
    { sku: "BB-01", name: "Biji Kopi Arabika", unit: "gram", cost: 250, min: 2000, base: 4500 },
    { sku: "BB-02", name: "Susu Segar", unit: "ml", cost: 22, min: 8000, base: 32000, category: "Dairy" },
    { sku: "BB-03", name: "Gula Aren Cair", unit: "ml", cost: 18, min: 1500, base: 5000 },
    { sku: "BB-04", name: "Bubuk Matcha", unit: "gram", cost: 320, min: 500, base: 900 },
    { sku: "BB-05", name: "Bubuk Cokelat", unit: "gram", cost: 180, min: 800, base: 1800 },
    { sku: "BB-06", name: "Teh Celup", unit: "pcs", cost: 800, min: 100, base: 350 },
    { sku: "BB-07", name: "Sirup Leci", unit: "ml", cost: 45, min: 800, base: 2000 },
    { sku: "BB-08", name: "Beras", unit: "gram", cost: 14, min: 15000, base: 40000, category: "Bahan Pokok" },
    { sku: "BB-09", name: "Ayam Fillet", unit: "gram", cost: 55, min: 5000, base: 16000, category: "Protein" },
    { sku: "BB-10", name: "Cabai Rawit", unit: "gram", cost: 60, min: 800, base: 3000, category: "Bumbu" },
    { sku: "BB-11", name: "Bawang Merah", unit: "gram", cost: 35, min: 800, base: 2500, category: "Bumbu" },
    { sku: "BB-12", name: "Minyak Goreng", unit: "ml", cost: 20, min: 3000, base: 10000, category: "Bahan Pokok" },
    { sku: "BB-13", name: "Tepung Terigu", unit: "gram", cost: 12, min: 2000, base: 6000, category: "Bahan Pokok" },
    { sku: "BB-14", name: "Kentang Beku", unit: "gram", cost: 32, min: 3000, base: 12000, category: "Frozen" },
    { sku: "BB-15", name: "Croissant Frozen", unit: "pcs", cost: 9000, min: 30, base: 100, category: "Frozen" },
    { sku: "BB-16", name: "Pisang Kepok", unit: "pcs", cost: 3500, min: 20, base: 60, category: "Buah" },
    { sku: "BB-17", name: "Keju Parut", unit: "gram", cost: 140, min: 500, base: 1800, category: "Dairy" },
    { sku: "BB-18", name: "Susu Kental Manis", unit: "ml", cost: 30, min: 500, base: 1800, category: "Dairy" },
    { sku: "BB-19", name: "Cup Plastik 16oz", unit: "pcs", cost: 1200, min: 100, base: 800, category: "Kemasan" },
    { sku: "BB-20", name: "Box Makanan", unit: "pcs", cost: 1800, min: 100, base: 800, category: "Kemasan" },
    { sku: "BB-21", name: "Es Batu", unit: "gram", cost: 2, min: 15000, base: 60000, category: "Bahan Pokok" },
    { sku: "BB-22", name: "Sambal Geprek", unit: "ml", cost: 33, min: 1000, base: 5000, category: "Setengah Jadi" },
    { sku: "BB-23", name: "Mie Kuning Basah", unit: "gram", cost: 18, min: 2000, base: 10000, category: "Bahan Pokok" },
    { sku: "BB-24", name: "Saus Teriyaki", unit: "ml", cost: 55, min: 600, base: 3000, category: "Bumbu" },
  ];
  const stock: Record<string, { id: string; cost: number }> = {};
  for (const s of stockSeeds) {
    const created = await prisma.stockItem.create({
      data: { sku: s.sku, name: s.name, unit: s.unit, cost: s.cost, minStock: s.min, category: s.category || "Bahan Baku" },
    });
    stock[s.sku] = { id: created.id, cost: s.cost };
  }

  // Saldo awal stok per cabang
  for (const s of stockSeeds) {
    const senopatiBase = Math.round(s.base * 0.7);
    const ckBase = Math.round(s.base * 6);
    await prisma.stockBalance.createMany({
      data: [
        { itemId: stock[s.sku].id, branchId: kemang.id, qty: s.base },
        { itemId: stock[s.sku].id, branchId: senopati.id, qty: senopatiBase },
        { itemId: stock[s.sku].id, branchId: ck.id, qty: ckBase },
      ],
    });
  }
  // Buat kondisi stok menipis untuk demo peringatan
  await prisma.stockBalance.update({
    where: { itemId_branchId: { itemId: stock["BB-24"].id, branchId: kemang.id } },
    data: { qty: 950 },
  });
  await prisma.stockBalance.update({
    where: { itemId_branchId: { itemId: stock["BB-04"].id, branchId: senopati.id } },
    data: { qty: 300 },
  });

  // ───────────── BOM / Resep ─────────────
  const menuBoms: { menu: string; lines: [string, number][] }[] = [
    { menu: "KP-01", lines: [["BB-01", 18], ["BB-02", 150], ["BB-03", 25], ["BB-19", 1], ["BB-21", 100]] },
    { menu: "KP-02", lines: [["BB-01", 18], ["BB-19", 1], ["BB-21", 150]] },
    { menu: "KP-03", lines: [["BB-01", 18], ["BB-02", 160], ["BB-19", 1]] },
    { menu: "NP-01", lines: [["BB-04", 12], ["BB-02", 180], ["BB-03", 20], ["BB-19", 1], ["BB-21", 100]] },
    { menu: "NP-02", lines: [["BB-05", 25], ["BB-02", 170], ["BB-03", 15], ["BB-19", 1], ["BB-21", 100]] },
    { menu: "NP-03", lines: [["BB-06", 1], ["BB-07", 30], ["BB-21", 150], ["BB-19", 1]] },
    { menu: "MK-01", lines: [["BB-08", 180], ["BB-09", 60], ["BB-10", 10], ["BB-11", 10], ["BB-12", 15], ["BB-20", 1]] },
    { menu: "MK-02", lines: [["BB-23", 200], ["BB-09", 40], ["BB-10", 10], ["BB-11", 10], ["BB-12", 15], ["BB-20", 1]] },
    { menu: "MK-03", lines: [["BB-09", 150], ["BB-22", 50], ["BB-08", 160], ["BB-12", 20], ["BB-20", 1]] },
    { menu: "MK-04", lines: [["BB-08", 180], ["BB-09", 130], ["BB-24", 40], ["BB-12", 5], ["BB-20", 1]] },
    { menu: "SN-01", lines: [["BB-14", 150], ["BB-12", 30], ["BB-20", 1]] },
    { menu: "SN-02", lines: [["BB-15", 1], ["BB-20", 1]] },
    { menu: "SN-03", lines: [["BB-16", 1], ["BB-13", 40], ["BB-17", 15], ["BB-18", 15], ["BB-12", 20], ["BB-20", 1]] },
    { menu: "PK-01", lines: [["BB-15", 1], ["BB-20", 1]] },
    { menu: "PK-02", lines: [["BB-20", 1], ["BB-19", 1]] },
  ];
  for (const mb of menuBoms) {
    const bom = await prisma.bom.create({
      data: { name: `Resep ${menus[mb.menu].name}`, productType: "MENU", productId: menus[mb.menu].id, outputQty: 1 },
    });
    await prisma.bomLine.createMany({
      data: mb.lines.map(([sku, qty]) => ({ bomId: bom.id, stockItemId: stock[sku].id, qty })),
    });
  }
  // BOM bertingkat: Sambal Geprek (bahan setengah jadi) dibuat dari cabai, bawang, minyak
  const bomSambal = await prisma.bom.create({
    data: { name: "Produksi Sambal Geprek (1 liter)", productType: "STOCK", productId: stock["BB-22"].id, outputQty: 1000, notes: "Bahan setengah jadi untuk Ayam Geprek" },
  });
  await prisma.bomLine.createMany({
    data: [
      { bomId: bomSambal.id, stockItemId: stock["BB-10"].id, qty: 400 },
      { bomId: bomSambal.id, stockItemId: stock["BB-11"].id, qty: 150 },
      { bomId: bomSambal.id, stockItemId: stock["BB-12"].id, qty: 150 },
    ],
  });

  // ───────────── Promosi, pelanggan, voucher ─────────────
  const promoDine = await prisma.promotion.create({
    data: { name: "Diskon 10% Jam Makan Siang", type: "PERCENT", value: 10, minPurchase: 100000, channel: "DINE_IN", isActive: true },
  });
  await prisma.promotion.create({
    data: { name: "Gratis Kentang Goreng", type: "FREE_ITEM", value: 0, minPurchase: 150000, freeItemId: menus["SN-01"].id, isActive: true },
  });
  await prisma.promotion.create({
    data: { name: "Potongan Rp 15.000 Kemang", type: "AMOUNT", value: 15000, minPurchase: 120000, branchId: kemang.id, isActive: true },
  });

  const customers = await Promise.all([
    prisma.customer.create({ data: { name: "Nadia Kusuma", phone: "081210001001", email: "nadia@mail.id", points: 2350, tier: "GOLD" } }),
    prisma.customer.create({ data: { name: "Arif Hidayat", phone: "081210001002", email: "arif@mail.id", points: 720, tier: "SILVER" } }),
    prisma.customer.create({ data: { name: "Dewi Lestari", phone: "081210001003", email: "dewi@mail.id", points: 120, tier: "BRONZE" } }),
    prisma.customer.create({ data: { name: "Rizky Ramadhan", phone: "081210001004", email: "rizky@mail.id", points: 5400, tier: "PLATINUM" } }),
    prisma.customer.create({ data: { name: "Citra Anggraini", phone: "081210001005", points: 30, tier: "BRONZE" } }),
  ]);
  await prisma.voucher.createMany({
    data: [
      { code: "HEMAT15", name: "Potongan Rp 15.000", pointsCost: 200, discountType: "AMOUNT", value: 15000 },
      { code: "KOPI20", name: "Diskon 20% Semua Menu", pointsCost: 350, discountType: "PERCENT", value: 20 },
      { code: "VIP25", name: "Diskon 25% Khusus Nadia", pointsCost: 500, discountType: "PERCENT", value: 25, customerId: customers[0].id },
    ],
  });

  // ───────────── Supplier, anggaran, purchasing ─────────────
  const supplierKopi = await prisma.supplier.create({ data: { name: "PT Kopi Nusantara", phone: "021-700-1001", email: "sales@kopinusantara.id", address: "Bandung, Jawa Barat" } });
  const supplierSusu = await prisma.supplier.create({ data: { name: "CV Susu Segar Jaya", phone: "021-700-1002", email: "order@sususegar.id", address: "Bogor, Jawa Barat" } });
  const supplierBahan = await prisma.supplier.create({ data: { name: "UD Bahan Makmur", phone: "021-700-1003", email: "bahanmakmur@mail.id", address: "Pasar Minggu, Jakarta" } });

  const period = periodKey(new Date());
  const budgetKmg = await prisma.budget.create({ data: { code: `BGT-KMG-${period}`, name: "Anggaran Bahan Baku Kemang", period, branchId: kemang.id, costCenter: "DAPUR", amount: 30000000 } });
  const budgetSnp = await prisma.budget.create({ data: { code: `BGT-SNP-${period}`, name: "Anggaran Bahan Baku Senopati", period, branchId: senopati.id, costCenter: "DAPUR", amount: 25000000 } });
  const budgetCk = await prisma.budget.create({ data: { code: `BGT-CK-${period}`, name: "Anggaran Produksi & Gudang", period, branchId: ck.id, costCenter: "PRODUKSI", amount: 40000000 } });
  await prisma.budget.create({ data: { code: `BGT-OPS-${period}`, name: "Anggaran Operasional Kantor", period, costCenter: "OPERASIONAL", amount: 15000000 } });

  // PO 1: sudah diterima & dibayar (5 hari lalu)
  const po1Date = daysAgo(5, 9, 0);
  const po1Items = [
    { sku: "BB-01", qty: 20000, price: 245 },
    { sku: "BB-02", qty: 60000, price: 21 },
  ];
  const po1Total = po1Items.reduce((s, i) => s + i.qty * i.price, 0);
  const po1 = await prisma.purchaseOrder.create({
    data: {
      poNo: "PO-2601-0001",
      branchId: ck.id,
      supplierId: supplierKopi.id,
      status: "RECEIVED",
      total: po1Total,
      budgetId: budgetCk.id,
      notes: "Restock mingguan biji kopi & susu",
      createdAt: po1Date,
      createdBy: gudang.id,
      expectedAt: daysAgo(4, 9, 0),
      items: { create: po1Items.map((i) => ({ itemId: stock[i.sku].id, qty: i.qty, price: i.price, receivedQty: i.qty })) },
    },
  });
  await prisma.budget.update({ where: { id: budgetCk.id }, data: { usedAmount: { increment: po1Total } } });
  const gr1 = await prisma.goodsReceipt.create({
    data: {
      grNo: "GR-2601-0001",
      poId: po1.id,
      branchId: ck.id,
      notes: "Diterima lengkap dan sesuai kualitas",
      receivedAt: daysAgo(4, 10, 0),
      receivedBy: gudang.id,
      items: { create: po1Items.map((i) => ({ itemId: stock[i.sku].id, qty: i.qty, unitCost: i.price })) },
    },
  });
  for (const i of po1Items) {
    await moveStock(prisma, {
      itemId: stock[i.sku].id,
      branchId: ck.id,
      qty: i.qty,
      type: "PURCHASE_RECEIPT",
      refType: "GOODS_RECEIPT",
      refId: gr1.id,
      unitCost: i.price,
      updateAverageCost: true,
      note: `Penerimaan ${gr1.grNo}`,
      createdBy: gudang.id,
    });
  }
  await postJournal(prisma, {
    branchId: ck.id,
    date: daysAgo(4, 10, 0),
    memo: `Penerimaan barang ${gr1.grNo} (${po1.poNo})`,
    refType: "GOODS_RECEIPT",
    refId: gr1.id,
    createdBy: gudang.id,
    journalNo: "JV-2601-0001",
    lines: [{ code: "1010", debit: po1Total }, { code: "2001", credit: po1Total }],
  });
  await prisma.supplierPayment.create({ data: { payNo: "SP-2601-0001", poId: po1.id, amount: po1Total, method: "TRANSFER", note: "Pelunasan PO", paidAt: daysAgo(4, 14, 0), paidBy: users[6].id } });
  await prisma.purchaseOrder.update({ where: { id: po1.id }, data: { paidAmount: po1Total } });
  await postJournal(prisma, {
    branchId: ck.id,
    date: daysAgo(4, 14, 0),
    memo: `Pembayaran utang ${po1.poNo}`,
    refType: "SUPPLIER_PAYMENT",
    refId: po1.id,
    createdBy: users[6].id,
    journalNo: "JV-2601-0002",
    lines: [{ code: "2001", debit: po1Total }, { code: "1002", credit: po1Total }],
  });

  // PO 2: masih berjalan (order hari ini)
  const po2Items = [
    { sku: "BB-15", qty: 300, price: 8800 },
    { sku: "BB-09", qty: 30000, price: 52000 / 1000 },
  ];
  const po2Total = po2Items.reduce((s, i) => s + i.qty * i.price, 0);
  await prisma.purchaseOrder.create({
    data: {
      poNo: "PO-2601-0002",
      branchId: kemang.id,
      supplierId: supplierBahan.id,
      status: "ORDERED",
      total: po2Total,
      budgetId: budgetKmg.id,
      notes: "Restock croissant frozen & ayam fillet",
      createdAt: daysAgo(0, 8, 30),
      createdBy: adminPos.id,
      expectedAt: daysAgo(-1, 9, 0),
      items: { create: po2Items.map((i) => ({ itemId: stock[i.sku].id, qty: i.qty, price: i.price })) },
    },
  });
  await prisma.budget.update({ where: { id: budgetKmg.id }, data: { usedAmount: { increment: po2Total } } });

  // ───────────── Transfer stok pusat → cabang ─────────────
  const tr1 = await prisma.stockTransfer.create({
    data: {
      transferNo: "TRF-2601-0001",
      fromBranchId: ck.id,
      toBranchId: kemang.id,
      status: "RECEIVED",
      mode: "NORMAL",
      notes: "Kiriman rutin mingguan",
      createdAt: daysAgo(3, 8, 0),
      deliveredAt: daysAgo(3, 9, 0),
      receivedAt: daysAgo(3, 11, 0),
      createdBy: gudang.id,
      items: {
        create: [
          { itemId: stock["BB-02"].id, qtyRequested: 20000, qtyDelivered: 20000, qtyReceived: 20000 },
          { itemId: stock["BB-22"].id, qtyRequested: 5000, qtyDelivered: 5000, qtyReceived: 5000 },
        ],
      },
    },
    include: { items: true },
  });
  for (const it of tr1.items) {
    const item = stockSeeds.find((s) => stock[s.sku].id === it.itemId)!;
    await moveStock(prisma, { itemId: it.itemId, branchId: ck.id, qty: -it.qtyDelivered, type: "TRANSFER_OUT", refType: "TRANSFER", refId: tr1.id, note: `Kirim ${tr1.transferNo}`, createdBy: gudang.id });
    await moveStock(prisma, { itemId: it.itemId, branchId: kemang.id, qty: it.qtyReceived, type: "TRANSFER_IN", refType: "TRANSFER", refId: tr1.id, note: `Terima ${tr1.transferNo}`, unitCost: item.cost, createdBy: gudang.id });
  }
  const tr2 = await prisma.stockTransfer.create({
    data: {
      transferNo: "TRF-2601-0002",
      fromBranchId: ck.id,
      toBranchId: senopati.id,
      status: "DELIVERED",
      mode: "NORMAL",
      notes: "Menunggu penerimaan cabang Senopati",
      createdAt: daysAgo(0, 8, 0),
      deliveredAt: daysAgo(0, 8, 30),
      createdBy: gudang.id,
      items: { create: [{ itemId: stock["BB-14"].id, qtyRequested: 6000, qtyDelivered: 6000 }] },
    },
  });
  await moveStock(prisma, { itemId: stock["BB-14"].id, branchId: ck.id, qty: -6000, type: "TRANSFER_OUT", refType: "TRANSFER", refId: tr2.id, note: `Kirim ${tr2.transferNo}`, createdBy: gudang.id });

  // ───────────── Produksi (multi-level BOM) ─────────────
  const prod1 = await prisma.productionOrder.create({
    data: { prodNo: "PRD-2601-0001", branchId: ck.id, bomId: bomSambal.id, qty: 3, status: "PLANNED", notes: "Produksi sambal untuk kiriman cabang", createdBy: chef.id },
  });
  await prisma.$transaction(async (tx) => {
    const res = await runProduction(tx, { branchId: ck.id, bomId: bomSambal.id, qty: 3, refId: prod1.id, createdBy: chef.id });
    await tx.productionOrder.update({ where: { id: prod1.id }, data: { status: "DONE", materialCost: res.materialCost, completedAt: daysAgo(0, 7, 30) } });
  });

  // ───────────── Sales Material B2B ─────────────
  const b2bItems = [
    { sku: "BB-22", qty: 1000, price: 45 },
    { sku: "BB-01", qty: 2000, price: 350 },
  ];
  const b2bTotal = b2bItems.reduce((s, i) => s + i.qty * i.price, 0);
  let b2bCogs = 0;
  const b2bSale = await prisma.materialSale.create({
    data: {
      saleNo: "B2B-2601-0001",
      fromBranchId: ck.id,
      partnerName: "Kafe Mitra Bintaro",
      total: b2bTotal,
      notes: "Penjualan bahan baku ke mitra franchise",
      createdAt: daysAgo(2, 13, 0),
      createdBy: gudang.id,
    },
  });
  for (const i of b2bItems) {
    const res = await moveStock(prisma, { itemId: stock[i.sku].id, branchId: ck.id, qty: -i.qty, type: "B2B_SALE", refType: "MATERIAL_SALE", refId: b2bSale.id, note: `Penjualan B2B ${b2bSale.saleNo}`, createdBy: gudang.id });
    b2bCogs += res.cost;
    await prisma.materialSaleItem.create({ data: { saleId: b2bSale.id, itemId: stock[i.sku].id, qty: i.qty, price: i.price, unitCost: res.unitCost } });
  }
  await prisma.materialSale.update({ where: { id: b2bSale.id }, data: { cogs: roundRp(b2bCogs) } });
  await postJournal(prisma, {
    branchId: ck.id,
    date: daysAgo(2, 13, 0),
    memo: `Penjualan bahan B2B ${b2bSale.saleNo}`,
    refType: "MATERIAL_SALE",
    refId: b2bSale.id,
    createdBy: gudang.id,
    journalNo: "JV-2601-0003",
    lines: [
      { code: "1002", debit: b2bTotal },
      { code: "4002", credit: b2bTotal },
      { code: "5001", debit: roundRp(b2bCogs) },
      { code: "1010", credit: roundRp(b2bCogs) },
    ],
  });

  // ───────────── Penyesuaian stok (stock opname) ─────────────
  const adj = await prisma.stockAdjustment.create({
    data: { adjNo: "ADJ-2601-0001", branchId: kemang.id, reason: "STOCK_OPNAME", notes: "Opname mingguan bahan frozen", createdAt: daysAgo(1, 17, 0), createdBy: kasirKmg.id },
  });
  const adjLines = [
    { sku: "BB-15", system: 30, counted: 27 },
    { sku: "BB-16", system: 40, counted: 38 },
  ];
  let adjDiffCost = 0;
  for (const l of adjLines) {
    const diff = l.counted - l.system;
    await prisma.stockAdjustmentItem.create({ data: { adjustmentId: adj.id, itemId: stock[l.sku].id, systemQty: l.system, countedQty: l.counted, diff } });
    if (diff !== 0) {
      const res = await moveStock(prisma, { itemId: stock[l.sku].id, branchId: kemang.id, qty: diff, type: "ADJUSTMENT", refType: "ADJUSTMENT", refId: adj.id, note: `Opname ${adj.adjNo}`, createdBy: kasirKmg.id });
      adjDiffCost += res.cost;
    }
  }
  if (adjDiffCost > 0) {
    await postJournal(prisma, {
      branchId: kemang.id,
      date: daysAgo(1, 17, 0),
      memo: `Selisih stock opname ${adj.adjNo}`,
      refType: "ADJUSTMENT",
      refId: adj.id,
      createdBy: kasirKmg.id,
      journalNo: "JV-2601-0004",
      lines: [{ code: "5001", debit: roundRp(adjDiffCost) }, { code: "1010", credit: roundRp(adjDiffCost) }],
    });
  }

  // ───────────── Kas keluar / masuk ─────────────
  const cash1 = await prisma.cashTransaction.create({
    data: { trxNo: "CSH-2601-0001", branchId: kemang.id, type: "PAYMENT", category: "Utilitas", amount: 2450000, method: "TRANSFER", note: "Listrik & internet bulan ini", createdAt: daysAgo(6, 15, 0), createdBy: users[6].id },
  });
  await postJournal(prisma, {
    branchId: kemang.id,
    date: daysAgo(6, 15, 0),
    memo: `Pembayaran utilitas ${cash1.trxNo}`,
    refType: "CASH_TRANSACTION",
    refId: cash1.id,
    createdBy: users[6].id,
    journalNo: "JV-2601-0005",
    lines: [{ code: "6101", debit: 2450000 }, { code: "1002", credit: 2450000 }],
  });
  const cash2 = await prisma.cashTransaction.create({
    data: { trxNo: "CSH-2601-0002", branchId: senopati.id, type: "RECEIVE", category: "Pendapatan lain", amount: 1500000, method: "TRANSFER", note: "Sewa rak produk mitra", createdAt: daysAgo(3, 16, 0), createdBy: users[6].id },
  });
  await postJournal(prisma, {
    branchId: senopati.id,
    date: daysAgo(3, 16, 0),
    memo: `Penerimaan lain ${cash2.trxNo}`,
    refType: "CASH_TRANSACTION",
    refId: cash2.id,
    createdBy: users[6].id,
    journalNo: "JV-2601-0006",
    lines: [{ code: "1002", debit: 1500000 }, { code: "4003", credit: 1500000 }],
  });

  // ───────────── Aset tetap + penyusutan ─────────────
  type AssetSeed = { code: string; name: string; branchId: string; category: string; monthsAgo: number; cost: number; salvage: number; life: number };
  const assetSeeds: AssetSeed[] = [
    { code: "AST-001", name: "Mesin Espresso La Marzocco", branchId: kemang.id, category: "Mesin Produksi", monthsAgo: 10, cost: 45000000, salvage: 5000000, life: 60 },
    { code: "AST-002", name: "Grinder Kopi Elektrik", branchId: kemang.id, category: "Mesin Produksi", monthsAgo: 10, cost: 8500000, salvage: 500000, life: 48 },
    { code: "AST-003", name: "Kulkas Display 2 Pintu", branchId: senopati.id, category: "Peralatan", monthsAgo: 8, cost: 12000000, salvage: 1000000, life: 60 },
    { code: "AST-004", name: "Tablet Kasir POS", branchId: kemang.id, category: "Elektronik", monthsAgo: 6, cost: 4500000, salvage: 0, life: 36 },
    { code: "AST-005", name: "Renovasi Interior Senopati", branchId: senopati.id, category: "Bangunan & Interior", monthsAgo: 12, cost: 35000000, salvage: 0, life: 60 },
    { code: "AST-006", name: "Oven Deck Central Kitchen", branchId: ck.id, category: "Mesin Produksi", monthsAgo: 4, cost: 18000000, salvage: 1000000, life: 72 },
  ];
  let jvAssetSeq = 10;
  for (const a of assetSeeds) {
    const purchaseDate = daysAgo(a.monthsAgo * 30, 10, 0);
    const asset = await prisma.fixedAsset.create({
      data: { code: a.code, name: a.name, branchId: a.branchId, category: a.category, purchaseDate, cost: a.cost, salvageValue: a.salvage, usefulLifeMonths: a.life },
    });
    const monthly = (a.cost - a.salvage) / a.life;
    for (let i = 0; i < Math.min(a.monthsAgo, 3); i++) {
      const d = new Date();
      d.setMonth(d.getMonth() - i, 28);
      d.setHours(18, 0, 0, 0);
      const per = periodKey(d);
      const exists = await prisma.assetDepreciation.findUnique({ where: { assetId_period: { assetId: asset.id, period: per } } });
      if (exists) continue;
      const journalNo = `JV-DEP-${String(jvAssetSeq++).padStart(4, "0")}`;
      await prisma.assetDepreciation.create({ data: { assetId: asset.id, period: per, amount: roundRp(monthly), journalNo } });
      await prisma.fixedAsset.update({ where: { id: asset.id }, data: { accumulatedDepreciation: { increment: roundRp(monthly) } } });
      await postJournal(prisma, {
        branchId: a.branchId,
        date: d,
        memo: `Penyusutan ${a.name} periode ${per}`,
        refType: "DEPRECIATION",
        refId: asset.id,
        type: "DEPRECIATION",
        journalNo,
        lines: [{ code: "6102", debit: roundRp(monthly) }, { code: "1210", credit: roundRp(monthly) }],
      });
    }
  }
  await prisma.assetMaintenance.createMany({
    data: [
      { assetId: (await prisma.fixedAsset.findUniqueOrThrow({ where: { code: "AST-001" } })).id, date: daysAgo(20), description: "Servis rutin & backflush mesin espresso", cost: 750000 },
      { assetId: (await prisma.fixedAsset.findUniqueOrThrow({ where: { code: "AST-003" } })).id, date: daysAgo(12), description: "Ganti karet pintu kulkas", cost: 320000 },
    ],
  });

  // ───────────── Reservasi ─────────────
  const res1Date = new Date();
  res1Date.setDate(res1Date.getDate() + 0);
  res1Date.setHours(19, 0, 0, 0);
  const res2Date = new Date();
  res2Date.setDate(res2Date.getDate() + 1);
  res2Date.setHours(12, 0, 0, 0);
  const res3Date = new Date();
  res3Date.setDate(res3Date.getDate() + 2);
  res3Date.setHours(18, 30, 0, 0);
  await prisma.reservation.createMany({
    data: [
      { branchId: kemang.id, tableId: kemangTables[5].id, customerName: "Keluarga Hartono", phone: "081311112222", pax: 6, dateTime: res1Date, status: "BOOKED", notes: "Meja dekat jendela, satu anak kecil", userId: kasirKmg.id },
      { branchId: kemang.id, tableId: kemangTables[1].id, customerName: "Rina & Rekan", phone: "081311113333", pax: 4, dateTime: res2Date, status: "BOOKED", notes: "Makan siang bisnis", userId: adminPos.id },
      { branchId: senopati.id, customerName: "Komunitas Kopi Senopati", phone: "081311114444", pax: 10, dateTime: res3Date, status: "BOOKED", notes: "Butuh area garden gabungan", userId: kasirSnp.id },
    ],
  });

  // ───────────── Riwayat penjualan 14 hari + shift ─────────────
  const historyMenus: { sku: string; opts?: string[][] }[] = [
    { sku: "KP-01" }, { sku: "KP-01" }, { sku: "KP-01" }, { sku: "KP-02" }, { sku: "KP-03" },
    { sku: "NP-01" }, { sku: "NP-02" }, { sku: "NP-03" },
    { sku: "MK-01" }, { sku: "MK-02" }, { sku: "MK-03" }, { sku: "MK-04" },
    { sku: "SN-01" }, { sku: "SN-02" }, { sku: "SN-03" },
    { sku: "PK-01", opts: [["KP-01"], ["KP-02"], ["KP-03"]] },
    { sku: "PK-02", opts: [["NP-03"]] },
  ];
  const payMethods = ["CASH", "CASH", "QRIS", "QRIS", "EDC", "GOPAY", "OVO", "VA", "SHOPEEPAY"];
  let orderSeq = 0;

  for (let day = 13; day >= 0; day--) {
    for (const [bIdx, br] of [kemang, senopati].entries()) {
      const isToday = day === 0;
      const openAt = daysAgo(day, 8, 0);
      const closer = bIdx === 0 ? kasirKmg : kasirSnp;
      const shift = await prisma.shift.create({
        data: { branchId: br.id, userId: closer.id, openingCash: 1000000, status: "OPEN", openedAt: openAt },
      });
      const tables = bIdx === 0 ? kemangTables : [];
      const count = isToday ? 6 : 7 + Math.floor(Math.random() * 4);
      let cashInDrawer = 0;
      for (let o = 0; o < count; o++) {
        const hour = 10 + Math.floor((o / count) * 11);
        const createdAt = daysAgo(day, hour, Math.floor(Math.random() * 50));
        if (createdAt.getTime() > Date.now()) createdAt.setTime(Date.now() - 1000 * 60 * (60 - o * 5));
        const itemCount = 1 + Math.floor(Math.random() * 3);
        const chosen: { menuItemId: string; qty: number; packageOptionIds?: string[] }[] = [];
        for (let i = 0; i < itemCount; i++) {
          const pick = rand(historyMenus);
          const qty = Math.random() < 0.75 ? 1 : 2;
          let packageOptionIds: string[] | undefined = undefined;
          if (pick.opts) {
            const groupOptions: string[] = [];
            if (pick.sku === "PK-01") {
              groupOptions.push(menus[rand(pick.opts[0])].id);
            } else {
              groupOptions.push(menus[rand(["MK-01", "MK-02", "MK-03"])].id, menus["NP-03"].id);
            }
            packageOptionIds = groupOptions;
          }
          chosen.push({ menuItemId: menus[pick.sku].id, qty, packageOptionIds });
        }
        const channelRoll = Math.random();
        const channel = channelRoll < 0.72 ? "DINE_IN" : channelRoll < 0.85 ? "TAKEAWAY" : channelRoll < 0.92 ? "GOFOOD" : channelRoll < 0.96 ? "GRABFOOD" : "SHOPEEFOOD";
        const orderType = channel === "DINE_IN" ? "DINE_IN" : channel === "TAKEAWAY" ? "TAKEAWAY" : "DELIVERY";
        let tableId: string | null = null;
        if (channel === "DINE_IN") {
          const tbl = bIdx === 0 ? rand(tables) : await prisma.diningTable.findFirst({ where: { branchId: senopati.id } });
          tableId = tbl?.id || null;
        }
        const discount = channel === "DINE_IN" && Math.random() < 0.12 ? 10000 : 0;
        const method = payMethods[(orderSeq++) % payMethods.length];
        const { order } = await prisma.$transaction(async (tx) => {
          const res = await createOrderCore(tx, {
            branchId: br.id,
            userId: closer.id,
            tableId,
            shiftId: shift.id,
            channel,
            orderType,
            items: chosen,
            manualDiscount: discount,
            autoPayMethod: method,
            createdAt,
            statusOverride: "COMPLETED",
            paidAtOverride: createdAt,
            idempotencyKey: `seed-${day}-${bIdx}-${o}`,
            skipFraud: true,
          });
          return res;
        }, { timeout: 30000 });
        if (method === "CASH") cashInDrawer += toNum(order.total);
        // Biarkan meja yang dipakai tidak permanen OCCUPIED
        await prisma.orderItem.updateMany({ where: { orderId: order.id }, data: { status: "SERVED" } });
      }
      if (isToday) {
        // shift hari ini dibiarkan OPEN untuk dipakai kasir
        console.log(`  Shift OPEN hari ini untuk ${br.name}`);
      } else {
        const expectedCash = roundRp(1000000 + cashInDrawer);
        await prisma.shift.update({
          where: { id: shift.id },
          data: { status: "CLOSED", closedAt: daysAgo(day, 21, 30), expectedCash, closingCash: expectedCash, difference: 0, notes: "Tutup shift terjadwal" },
        });
      }
    }
  }

  // Kosongkan status meja (kecuali 1 meja terisi untuk demo)
  await prisma.diningTable.updateMany({ data: { status: "AVAILABLE" } });
  const activeTodayOrders = await prisma.order.findMany({ where: { branchId: kemang.id, status: "PENDING", paymentStatus: "PAID" }, orderBy: { createdAt: "desc" }, take: 3 });
  if (activeTodayOrders.length > 0) {
    await prisma.order.updateMany({ where: { id: { in: activeTodayOrders.map((o) => o.id) } }, data: { status: "COMPLETED" } });
  }

  // ── Pesanan aktif untuk papan dapur & demo POS ──
  const openShiftKmg = await prisma.shift.findFirst({ where: { branchId: kemang.id, status: "OPEN" }, orderBy: { openedAt: "desc" } });
  const openShiftSnp = await prisma.shift.findFirst({ where: { branchId: senopati.id, status: "OPEN" }, orderBy: { openedAt: "desc" } });
  const now = new Date();

  const { order: activeDine } = await prisma.$transaction((tx) =>
    createOrderCore(tx, {
      branchId: kemang.id,
      userId: kasirKmg.id,
      tableId: kemangTables[2].id, // K03
      shiftId: openShiftKmg?.id,
      channel: "DINE_IN",
      orderType: "DINE_IN",
      guests: 2,
      customerName: "Nadia Kusuma",
      customerId: customers[0].id,
      items: [
        { menuItemId: menus["KP-01"].id, qty: 1 },
        { menuItemId: menus["MK-03"].id, qty: 1, notes: "Sambal dipisah" },
        { menuItemId: menus["SN-01"].id, qty: 1 },
      ],
      manualDiscount: 10000,
      autoPayMethod: "QRIS",
      createdAt: new Date(now.getTime() - 8 * 60 * 1000),
    })
  ).catch((e) => { throw e; });
  await prisma.order.update({ where: { id: activeDine.id }, data: { status: "PREPARING" } });
  await prisma.orderItem.updateMany({ where: { orderId: activeDine.id }, data: { status: "PREPARING" } });

  await prisma.$transaction((tx) =>
    createOrderCore(tx, {
      branchId: kemang.id,
      tableId: kemangTables[2].id,
      channel: "QR",
      orderType: "DINE_IN",
      customerName: "Tamu QR K03",
      guests: 2,
      items: [
        { menuItemId: menus["NP-01"].id, qty: 1 },
        { menuItemId: menus["SN-02"].id, qty: 1 },
      ],
      notes: "Pesanan QR dari meja K03",
      createdAt: new Date(now.getTime() - 3 * 60 * 1000),
      skipFraud: true,
    })
  );
  await prisma.$transaction((tx) =>
    createOrderCore(tx, {
      branchId: senopati.id,
      shiftId: openShiftSnp?.id,
      userId: kasirSnp.id,
      channel: "GOFOOD",
      orderType: "DELIVERY",
      customerName: "GoFood #GF-77120",
      items: [
        { menuItemId: menus["PK-01"].id, qty: 1, packageOptionIds: [menus["KP-02"].id] },
        { menuItemId: menus["MK-01"].id, qty: 1 },
      ],
      payments: [{ method: "VA", amount: 0, reference: "GOFOOD-SETTLEMENT-77120" }],
      autoPayMethod: "VA",
      createdAt: new Date(now.getTime() - 12 * 60 * 1000),
      skipFraud: true,
    })
  );
  await prisma.$transaction((tx) =>
    createOrderCore(tx, {
      branchId: kemang.id,
      shiftId: openShiftKmg?.id,
      userId: kasirKmg.id,
      channel: "KIOSK",
      orderType: "TAKEAWAY",
      customerName: "Kiosk #KSK-0031",
      items: [
        { menuItemId: menus["PK-02"].id, qty: 1, packageOptionIds: [menus["MK-02"].id, menus["NP-03"].id] },
        { menuItemId: menus["MK-03"].id, qty: 1 },
      ],
      autoPayMethod: "QRIS",
      createdAt: new Date(now.getTime() - 20 * 60 * 1000),
      skipFraud: true,
    })
  );
  // Meja K03 terisi
  await prisma.diningTable.update({ where: { id: kemangTables[2].id }, data: { status: "OCCUPIED" } });

  const counts = {
    branches: await prisma.branch.count(),
    users: await prisma.user.count(),
    menuItems: await prisma.menuItem.count(),
    stockItems: await prisma.stockItem.count(),
    orders: await prisma.order.count(),
    journals: await prisma.journalEntry.count(),
    assets: await prisma.fixedAsset.count(),
  };
  console.log("Seed selesai:", counts);
  console.log("Login demo: admin@imbs.id / demo1234 (PIN 1111)");
  console.log("Cabang:", branches.map((b) => b.name).join(", "));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
