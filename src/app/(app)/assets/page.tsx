import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { periodKey } from "@/lib/money";
import AssetsClient from "./AssetsClient";

export const dynamic = "force-dynamic";

export default async function AssetsPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "assets")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const assets = await prisma.fixedAsset.findMany({
    where: { branchId: branch.id },
    orderBy: { code: "asc" },
    include: {
      depreciations: { orderBy: { period: "desc" }, take: 6 },
      maintenances: { orderBy: { date: "desc" } },
    },
  });

  return (
    <AssetsClient
      branch={{ id: branch.id, name: branch.name }}
      period={periodKey(new Date())}
      assets={assets.map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        category: a.category,
        purchaseDate: a.purchaseDate.toISOString(),
        cost: a.cost,
        salvageValue: a.salvageValue,
        usefulLifeMonths: a.usefulLifeMonths,
        accumulatedDepreciation: a.accumulatedDepreciation,
        status: a.status,
        saleValue: a.saleValue,
        disposedAt: a.disposedAt?.toISOString() || null,
        depreciations: a.depreciations.map((d) => ({ id: d.id, period: d.period, amount: d.amount, journalNo: d.journalNo })),
        maintenances: a.maintenances.map((m) => ({ id: m.id, date: m.date.toISOString(), description: m.description, cost: m.cost })),
      }))}
    />
  );
}
