import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { packageOptionNames } from "@/lib/item-options";
import KdsClient from "./KdsClient";

export const dynamic = "force-dynamic";

export default async function KdsPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "kds")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const orders = await prisma.order.findMany({
    where: { branchId: branch.id, status: { in: ["PENDING", "PREPARING", "READY"] } },
    orderBy: { createdAt: "asc" },
    include: { items: true, table: { select: { name: true } } },
  });

  return (
    <KdsClient
      branch={{ id: branch.id, name: branch.name }}
      initialOrders={orders.map((o) => ({
        id: o.id,
        orderNo: o.orderNo,
        channel: o.channel,
        status: o.status,
        paymentStatus: o.paymentStatus,
        tableName: o.table?.name || null,
        customerName: o.customerName,
        notes: o.notes,
        createdAt: o.createdAt.toISOString(),
        items: o.items.map((i) => ({
          id: i.id,
          name: i.name,
          qty: i.qty,
          notes: i.notes,
          station: i.station,
          packageOptions: packageOptionNames(i.packageOptions),
        })),
      }))}
    />
  );
}
