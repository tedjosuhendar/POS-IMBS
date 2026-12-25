import Link from "next/link";
import { prisma } from "@/lib/prisma";
import SelfOrderClient from "@/components/SelfOrderClient";
import { publicGatewayInfo } from "@/lib/midtrans";
import { toNum } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function KioskPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const sp = await searchParams;
  const branches = await prisma.branch.findMany({ where: { isActive: true }, orderBy: { name: "asc" } });
  const outlets = branches.filter((b) => b.type === "OUTLET");
  const branch = branches.find((b) => b.id === sp.branch) || outlets[0] || branches[0];
  if (!branch) {
    return <main className="grid min-h-dvh place-items-center p-6 text-sm text-ink/60">Belum ada cabang aktif.</main>;
  }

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
    <>
      {outlets.length > 1 && (
        <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 gap-1.5 rounded-full bg-white/90 p-1.5 shadow-[0_18px_40px_-20px_rgba(28,23,69,0.6)] backdrop-blur-xl">
          {outlets.map((b) => (
            <Link
              key={b.id}
              href={`/kiosk?branch=${b.id}`}
              className={`rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-colors ${b.id === branch.id ? "bg-violet text-white" : "text-violet/70 hover:bg-violet-soft"}`}
            >
              {b.name}
            </Link>
          ))}
        </div>
      )}
      <SelfOrderClient
        mode="KIOSK"
        gateway={publicGatewayInfo()}
        branch={{ id: branch.id, name: branch.name, taxRate: branch.taxRate, serviceRate: branch.serviceRate }}
        table={null}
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
    </>
  );
}
