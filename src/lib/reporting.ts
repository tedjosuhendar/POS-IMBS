import type { Prisma, PrismaClient } from "@prisma/client";
import { roundRp, toNum } from "./money";

type Db = Prisma.TransactionClient | PrismaClient;

type BomRow = { id: string; name: string; productType: string; productId: string; outputQty: number; lines: { stockItemId: string; qty: number; yieldFactor: number }[] };

/**
 * Margin menu dinamis: HPP dihitung ulang dari resep (termasuk bahan setengah jadi bertingkat
 * dan faktor susut/yield), lalu dibandingkan dengan harga jual cabang yang berlaku.
 */
export async function computeMenuMargins(prismaClient: Db, branchId: string) {
  const [boms, menus, items] = await Promise.all([
    prismaClient.bom.findMany({ include: { lines: true } }),
    prismaClient.menuItem.findMany({ where: { isActive: true }, include: { branchItems: { where: { branchId } } } }),
    prismaClient.stockItem.findMany({ select: { id: true, name: true, cost: true, unit: true } }),
  ]);
  const costMap = new Map((items as { id: string; name: string; cost: unknown; unit: string }[]).map((i) => [i.id, { ...i, cost: toNum(i.cost as never) }]));
  const bomByProduct = new Map((boms as BomRow[]).map((b) => [`${b.productType}:${b.productId}`, b]));

  function stockUnitCost(stockItemId: string, depth = 0): number {
    const stock = costMap.get(stockItemId);
    const fallback = stock?.cost || 0;
    if (depth > 6) return fallback;
    const semi = bomByProduct.get(`STOCK:${stockItemId}`);
    if (semi && semi.lines.length > 0 && semi.outputQty > 0) {
      const cost = bomCost(semi, depth + 1);
      // Pakai resep produksi bila lebih tinggi dari harga rata-rata (mencerminkan biaya bahan terkini).
      return Math.max(fallback, cost);
    }
    return fallback;
  }

  function bomCost(bom: BomRow, depth = 0): number {
    let total = 0;
    for (const line of bom.lines) {
      const need = (line.qty / Math.max(0.0001, line.yieldFactor || 1)) / Math.max(0.0001, bom.outputQty);
      total += need * stockUnitCost(line.stockItemId, depth);
    }
    return roundRp(total);
  }

  const rows: { id: string; sku: string; name: string; price: number; cost: number; margin: number; marginPct: number }[] = [];
  for (const menu of menus as unknown as { id: string; sku: string; name: string; price: unknown; branchItems: { price: unknown }[] }[]) {
    const bom = bomByProduct.get(`MENU:${menu.id}`);
    if (!bom) continue;
    const cost = bomCost(bom);
    const price = toNum((menu.branchItems[0]?.price ?? menu.price) as never);
    if (price <= 0) continue;
    const margin = roundRp(price - cost);
    rows.push({
      id: menu.id,
      sku: menu.sku,
      name: menu.name,
      price,
      cost,
      margin,
      marginPct: price > 0 ? roundRp((margin / price) * 100) : 0,
    });
  }
  rows.sort((a, b) => b.marginPct - a.marginPct);
  return rows;
}
