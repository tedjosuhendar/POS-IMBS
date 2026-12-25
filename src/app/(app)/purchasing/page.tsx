import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { periodKey, toNum } from "@/lib/money";
import PurchasingClient from "./PurchasingClient";

export const dynamic = "force-dynamic";

export default async function PurchasingPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "purchasing")) redirect("/dashboard");
  const branch = await getActiveBranch(user);
  const period = periodKey(new Date());

  const [suppliers, budgets, items, orders] = await Promise.all([
    prisma.supplier.findMany({ orderBy: { name: "asc" } }),
    prisma.budget.findMany({ where: { OR: [{ branchId: branch.id }, { branchId: null }] }, orderBy: { createdAt: "desc" } }),
    prisma.stockItem.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    prisma.purchaseOrder.findMany({
      where: { branchId: branch.id },
      orderBy: { createdAt: "desc" },
      take: 15,
      include: {
        supplier: { select: { name: true } },
        budget: { select: { name: true } },
        items: { include: { item: { select: { name: true, unit: true } } } },
        receipts: { select: { grNo: true, receivedAt: true } },
        payments: { select: { payNo: true, amount: true, paidAt: true } },
      },
    }),
  ]);

  return (
    <PurchasingClient
      branch={{ id: branch.id, name: branch.name }}
      period={period}
      suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))}
      budgets={budgets.map((b) => ({ id: b.id, name: b.name, amount: toNum(b.amount), usedAmount: toNum(b.usedAmount), period: b.period }))}
      items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, cost: toNum(i.cost) }))}
      orders={orders.map((o) => ({
        id: o.id,
        poNo: o.poNo,
        supplierName: o.supplier.name,
        budgetName: o.budget?.name || null,
        status: o.status,
        total: toNum(o.total),
        paidAmount: toNum(o.paidAmount),
        notes: o.notes,
        createdAt: o.createdAt.toISOString(),
        expectedAt: o.expectedAt?.toISOString() || null,
        items: o.items.map((i) => ({ id: i.id, name: i.item.name, unit: i.item.unit, qty: i.qty, price: toNum(i.price), receivedQty: i.receivedQty })),
        receipts: o.receipts.map((r) => ({ grNo: r.grNo, receivedAt: r.receivedAt.toISOString() })),
        payments: o.payments.map((p) => ({ payNo: p.payNo, amount: toNum(p.amount), paidAt: p.paidAt.toISOString() })),
      }))}
    />
  );
}
