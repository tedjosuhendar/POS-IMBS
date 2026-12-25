import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import B2bClient from "./B2bClient";
import { toNum } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function B2bPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "b2b")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const [balances, sales] = await Promise.all([
    prisma.stockBalance.findMany({ where: { branchId: branch.id }, include: { item: true } }),
    prisma.materialSale.findMany({
      where: { fromBranchId: branch.id },
      orderBy: { createdAt: "desc" },
      take: 12,
      include: { items: { include: { item: { select: { name: true, unit: true } } } } },
    }),
  ]);

  return (
    <B2bClient
      branch={{ id: branch.id, name: branch.name }}
      stock={balances
        .map((b) => ({ id: b.itemId, name: b.item.name, unit: b.item.unit, qty: b.qty, cost: toNum(b.item.cost) }))
        .sort((a, b) => a.name.localeCompare(b.name))}
      sales={sales.map((s) => ({
        id: s.id,
        saleNo: s.saleNo,
        partnerName: s.partnerName,
        total: toNum(s.total),
        cogs: toNum(s.cogs),
        notes: s.notes,
        createdAt: s.createdAt.toISOString(),
        items: s.items.map((i) => ({ id: i.id, name: i.item.name, unit: i.item.unit, qty: i.qty, price: toNum(i.price) })),
      }))}
    />
  );
}
