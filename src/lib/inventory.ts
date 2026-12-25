import { Prisma } from "@prisma/client";
import { roundRp, toNum } from "./money";

type Tx = Prisma.TransactionClient;

export async function moveStock(
  tx: Tx,
  opts: {
    itemId: string;
    branchId: string;
    qty: number; // negatif = keluar, positif = masuk
    type: string;
    refType?: string;
    refId?: string;
    note?: string;
    unitCost?: number;
    createdBy?: string | null;
    updateAverageCost?: boolean;
  }
) {
  const item = await tx.stockItem.findUniqueOrThrow({ where: { id: opts.itemId } });
  let unitCost = opts.unitCost ?? toNum(item.cost);
  if (opts.qty > 0 && opts.updateAverageCost && opts.unitCost !== undefined) {
    const bal = await tx.stockBalance.findUnique({
      where: { itemId_branchId: { itemId: opts.itemId, branchId: opts.branchId } },
    });
    const oldQty = bal?.qty ?? 0;
    if (oldQty > 0) {
      unitCost = roundRp((oldQty * toNum(item.cost) + opts.qty * opts.unitCost) / (oldQty + opts.qty));
    } else {
      unitCost = roundRp(opts.unitCost);
    }
    await tx.stockItem.update({ where: { id: opts.itemId }, data: { cost: unitCost } });
  }

  await tx.stockBalance.upsert({
    where: { itemId_branchId: { itemId: opts.itemId, branchId: opts.branchId } },
    update: { qty: { increment: opts.qty } },
    create: { itemId: opts.itemId, branchId: opts.branchId, qty: opts.qty },
  });

  await tx.stockMovement.create({
    data: {
      itemId: opts.itemId,
      branchId: opts.branchId,
      qty: opts.qty,
      unitCost,
      type: opts.type,
      refType: opts.refType,
      refId: opts.refId,
      note: opts.note,
      createdBy: opts.createdBy,
    },
  });
  return { cost: roundRp(Math.abs(opts.qty) * unitCost), unitCost };
}

async function getBomForProduct(tx: Tx, productType: "MENU" | "STOCK", productId: string) {
  return tx.bom.findFirst({
    where: { productType, productId },
    include: { lines: true },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Mengurangi stok untuk satu bahan. Jika bahan setengah jadi punya BOM dan stok
 * tidak mencukupi, kebutuhan dipecah ke bahan baku penyusunnya (multi-level BOM).
 */
export async function consumeStockItem(
  tx: Tx,
  branchId: string,
  stockItemId: string,
  qty: number,
  meta: {
    refType?: string;
    refId?: string;
    note?: string;
    createdBy?: string | null;
    allowExplode?: boolean;
    movementType?: string;
  }
): Promise<number> {
  if (qty <= 0) return 0;
  if (meta.allowExplode) {
    const bal = await tx.stockBalance.findUnique({
      where: { itemId_branchId: { itemId: stockItemId, branchId } },
    });
    if ((bal?.qty ?? 0) < qty) {
      const bom = await getBomForProduct(tx, "STOCK", stockItemId);
      if (bom) {
        let cost = 0;
        const times = qty / bom.outputQty;
        for (const line of bom.lines) {
          const need = (line.qty / Math.max(0.0001, line.yieldFactor || 1)) * times;
          cost += await consumeStockItem(tx, branchId, line.stockItemId, need, meta);
        }
        return cost;
      }
    }
  }
  const res = await moveStock(tx, {
    itemId: stockItemId,
    branchId,
    qty: -qty,
    type: meta.movementType || "SALES_CONSUMPTION",
    refType: meta.refType,
    refId: meta.refId,
    note: meta.note,
    createdBy: meta.createdBy,
  });
  return res.cost;
}

/** Mengurangi stok untuk satu menu berdasarkan resep/BOM. Mengembalikan HPP. */
export async function consumeMenuItem(
  tx: Tx,
  branchId: string,
  menuItemId: string,
  qty: number,
  meta: { refType?: string; refId?: string; note?: string; createdBy?: string | null }
) {
  const bom = await getBomForProduct(tx, "MENU", menuItemId);
  if (!bom) return 0;
  let cost = 0;
  const times = qty / bom.outputQty;
  for (const line of bom.lines) {
    const need = (line.qty / Math.max(0.0001, line.yieldFactor || 1)) * times;
    cost += await consumeStockItem(tx, branchId, line.stockItemId, need, {
      refType: meta.refType || "ORDER",
      refId: meta.refId,
      note: meta.note,
      createdBy: meta.createdBy,
      allowExplode: true,
    });
  }
  return roundRp(cost);
}

/** Mengembalikan stok menu ke cabang saat refund/void, mengembalikan nilai HPP bahan. */
export async function restockMenuItem(
  tx: Tx,
  branchId: string,
  menuItemId: string,
  qty: number,
  meta: { refType?: string; refId?: string; note?: string; createdBy?: string | null }
) {
  const bom = await getBomForProduct(tx, "MENU", menuItemId);
  if (!bom || qty <= 0) return 0;
  let cost = 0;
  const times = qty / bom.outputQty;
  for (const line of bom.lines) {
    const back = (line.qty / Math.max(0.0001, line.yieldFactor || 1)) * times;
    const res = await moveStock(tx, {
      itemId: line.stockItemId,
      branchId,
      qty: back,
      type: "RETURN",
      refType: meta.refType || "REFUND",
      refId: meta.refId,
      note: meta.note || "Stok kembali dari refund",
      createdBy: meta.createdBy,
    });
    cost += res.cost;
  }
  return roundRp(cost);
}

/** Mengembalikan stok untuk satu baris pesanan (menu utama + isi paket). */
export async function restockOrderItem(
  tx: Tx,
  branchId: string,
  input: { menuItemId: string; qty: number; packageOptionIds?: string[] },
  meta: { refId?: string; createdBy?: string | null; refType?: string; note?: string }
) {
  let cost = await restockMenuItem(tx, branchId, input.menuItemId, input.qty, {
    refType: meta.refType || "REFUND",
    refId: meta.refId,
    note: meta.note,
    createdBy: meta.createdBy,
  });
  for (const optionId of input.packageOptionIds || []) {
    cost += await restockMenuItem(tx, branchId, optionId, input.qty, {
      refType: meta.refType || "REFUND",
      refId: meta.refId,
      note: meta.note,
      createdBy: meta.createdBy,
    });
  }
  return roundRp(cost);
}

/** Mengurangi stok untuk item pesanan: menu utama + pilihan komponen paket. */
export async function consumeOrderItem(
  tx: Tx,
  branchId: string,
  input: { menuItemId: string; qty: number; packageOptionIds?: string[] },
  meta: { refId?: string; createdBy?: string | null }
) {
  let cost = await consumeMenuItem(tx, branchId, input.menuItemId, input.qty, {
    refType: "ORDER",
    refId: meta.refId,
    note: "Pemakaian bahan penjualan",
    createdBy: meta.createdBy,
  });
  for (const optionId of input.packageOptionIds || []) {
    // optionId adalah menuItemId komponen
    cost += await consumeMenuItem(tx, branchId, optionId, input.qty, {
      refType: "ORDER",
      refId: meta.refId,
      note: "Komponen paket",
      createdBy: meta.createdBy,
    });
  }
  return roundRp(cost);
}

/** Menjalankan produksi: konsumsi bahan sesuai BOM dan tambahkan stok hasil produksi. */
export async function runProduction(
  tx: Tx,
  opts: {
    branchId: string;
    bomId: string;
    qty: number; // jumlah batch
    refId?: string;
    note?: string;
    createdBy?: string | null;
  }
) {
  const bom = await tx.bom.findUniqueOrThrow({ where: { id: opts.bomId }, include: { lines: true } });
  const outQty = bom.outputQty * opts.qty;
  let materialCost = 0;
  for (const line of bom.lines) {
    const need = (line.qty / Math.max(0.0001, line.yieldFactor || 1)) * opts.qty;
    materialCost += await consumeStockItem(tx, opts.branchId, line.stockItemId, need, {
      refType: "PRODUCTION",
      refId: opts.refId,
      note: opts.note || `Produksi ${bom.name}`,
      createdBy: opts.createdBy,
      allowExplode: true,
      movementType: "PRODUCTION_OUT",
    });
  }
  materialCost = roundRp(materialCost);

  if (bom.productType === "STOCK") {
    await moveStock(tx, {
      itemId: bom.productId,
      branchId: opts.branchId,
      qty: outQty,
      type: "PRODUCTION_IN",
      refType: "PRODUCTION",
      refId: opts.refId,
      note: opts.note || `Hasil produksi ${bom.name}`,
      createdBy: opts.createdBy,
      ...(outQty > 0 ? { unitCost: roundRp(materialCost / outQty), updateAverageCost: true } : {}),
    });
  }
  return { materialCost, outputQty: outQty };
}
