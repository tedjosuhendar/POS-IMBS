import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import SelfOrderClient from "@/components/SelfOrderClient";
import { publicGatewayInfo } from "@/lib/midtrans";
import { toNum } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function QrOrderPage({ params }: { params: Promise<{ branchId: string; tableId: string }> }) {
  const { branchId, tableId } = await params;
  const [branch, table] = await Promise.all([
    prisma.branch.findUnique({ where: { id: branchId } }),
    prisma.diningTable.findUnique({ where: { id: tableId } }),
  ]);
  if (!branch || !branch.isActive || !table || table.branchId !== branch.id) notFound();

  const categories = await prisma.category.findMany({
    orderBy: { sortOrder: "asc" },
    include: {
      menuItems: {
        where: { isActive: true, branchItems: { none: { branchId: branch.id, isAvailable: false } } },
        include: {
          branchItems: { where: { branchId: branch.id } },
          packageGroups: { include: { options: { include: { component: { select: { id: true, name: true } } } } } },
        },
        orderBy: { name: "asc" },
      },
    },
  });

  return (
    <SelfOrderClient
      mode="QR"
      gateway={publicGatewayInfo()}
      branch={{ id: branch.id, name: branch.name, taxRate: branch.taxRate, serviceRate: branch.serviceRate }}
      table={{ id: table.id, name: table.name }}
      catalog={categories
        .filter((c) => c.menuItems.length > 0)
        .map((c) => ({
          id: c.id,
          name: c.name,
          items: c.menuItems.map((m) => ({
            id: m.id,
            name: m.name,
            description: m.description,
            price: toNum(m.branchItems[0]?.price ?? m.price),
            icon: m.icon,
            color: m.color,
            isPackage: m.isPackage,
            packageGroups: m.packageGroups.map((g) => ({
              id: g.id,
              name: g.name,
              minSelect: g.minSelect,
              maxSelect: g.maxSelect,
              options: g.options.map((o) => ({ menuItemId: o.componentId, name: o.component.name, extraPrice: toNum(o.extraPrice) })),
            })),
          })),
        }))}
    />
  );
}
