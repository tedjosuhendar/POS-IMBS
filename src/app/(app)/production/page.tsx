import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import ProductionClient from "./ProductionClient";
import { toNum } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function ProductionPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "production")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const [boms, menus, stockItems, orders] = await Promise.all([
    prisma.bom.findMany({ include: { lines: { include: { stockItem: { select: { name: true, unit: true, cost: true } } } } }, orderBy: { createdAt: "asc" } }),
    prisma.menuItem.findMany({ select: { id: true, name: true } }),
    prisma.stockItem.findMany({ include: { balances: { where: { branchId: branch.id } } }, orderBy: { name: "asc" } }),
    prisma.productionOrder.findMany({ where: { branchId: branch.id }, orderBy: { createdAt: "desc" }, take: 12 }),
  ]);
  const menuMap = new Map(menus.map((m) => [m.id, m.name]));
  const stockMap = new Map(stockItems.map((s) => [s.id, { name: s.name, unit: s.unit, cost: toNum(s.cost), qty: s.balances[0]?.qty ?? 0 }]));

  return (
    <ProductionClient
      branch={{ id: branch.id, name: branch.name }}
      boms={boms.map((b) => ({
        id: b.id,
        name: b.name,
        productType: b.productType,
        productName: b.productType === "STOCK" ? stockMap.get(b.productId)?.name || "Bahan" : menuMap.get(b.productId) || "Menu",
        productUnit: b.productType === "STOCK" ? stockMap.get(b.productId)?.unit || "" : "porsi",
        outputQty: b.outputQty,
        notes: b.notes,
        lines: b.lines.map((l) => ({ id: l.id, name: l.stockItem.name, unit: l.stockItem.unit, qty: l.qty, cost: toNum(l.stockItem.cost), stockQty: stockMap.get(l.stockItemId)?.qty ?? 0 })),
      }))}
      productionOrders={orders.map((o) => ({
        id: o.id,
        prodNo: o.prodNo,
        qty: o.qty,
        status: o.status,
        materialCost: toNum(o.materialCost),
        notes: o.notes,
        createdAt: o.createdAt.toISOString(),
        completedAt: o.completedAt?.toISOString() || null,
        bomName: boms.find((b) => b.id === o.bomId)?.name || "Resep",
      }))}
    />
  );
}
