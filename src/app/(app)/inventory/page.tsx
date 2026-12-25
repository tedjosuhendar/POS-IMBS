import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getBranchContext, isBranchLocked } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import InventoryClient from "./InventoryClient";
import { toNum } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function InventoryPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "inventory")) redirect("/dashboard");
  const { active: branch, branches } = await getBranchContext(user);

  const [stockItems, balances, movements, transfers, adjustments] = await Promise.all([
    prisma.stockItem.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    prisma.stockBalance.findMany({ where: { branchId: branch.id }, include: { item: true } }),
    prisma.stockMovement.findMany({ where: { branchId: branch.id }, include: { item: { select: { name: true, unit: true } } }, orderBy: { createdAt: "desc" }, take: 25 }),
    prisma.stockTransfer.findMany({
      where: { OR: [{ fromBranchId: branch.id }, { toBranchId: branch.id }] },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { fromBranch: { select: { name: true } }, toBranch: { select: { name: true } }, items: { include: { item: { select: { name: true, unit: true } } } } },
    }),
    prisma.stockAdjustment.findMany({
      where: { branchId: branch.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { items: { include: { item: { select: { name: true, unit: true } } } } },
    }),
  ]);

  const balanceMap = new Map(balances.map((b) => [b.itemId, b.qty]));
  const stockRows = stockItems.map((i) => {
    const qty = balanceMap.get(i.id) ?? 0;
    return { id: i.id, sku: i.sku, name: i.name, unit: i.unit, category: i.category, qty, min: i.minStock, cost: toNum(i.cost), value: qty * toNum(i.cost) };
  });

  return (
    <InventoryClient
      lockFromBranchId={isBranchLocked(user) ? user.branchId : null}
      branch={{ id: branch.id, name: branch.name }}
      branches={branches.map((b) => ({ id: b.id, name: b.name, type: b.type }))}
      stockItems={stockItems.map((i) => ({ id: i.id, name: i.name, unit: i.unit, cost: toNum(i.cost), min: i.minStock }))}
      stockRows={stockRows.sort((a, b) => a.name.localeCompare(b.name))}
      movements={movements.map((m) => ({ id: m.id, itemName: m.item.name, unit: m.item.unit, type: m.type, qty: m.qty, note: m.note, createdAt: m.createdAt.toISOString() }))}
      transfers={transfers.map((t) => ({
        id: t.id,
        transferNo: t.transferNo,
        fromName: t.fromBranch.name,
        toName: t.toBranch.name,
        toBranchId: t.toBranchId,
        status: t.status,
        mode: t.mode,
        createdAt: t.createdAt.toISOString(),
        items: t.items.map((i) => ({ name: i.item.name, unit: i.item.unit, qty: i.qtyDelivered, received: i.qtyReceived })),
      }))}
      adjustments={adjustments.map((a) => ({
        id: a.id,
        adjNo: a.adjNo,
        reason: a.reason,
        notes: a.notes,
        createdAt: a.createdAt.toISOString(),
        items: a.items.map((i) => ({ name: i.item.name, unit: i.item.unit, systemQty: i.systemQty, countedQty: i.countedQty, diff: i.diff })),
      }))}
    />
  );
}
