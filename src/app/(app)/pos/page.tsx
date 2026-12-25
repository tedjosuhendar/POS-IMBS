import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { publicGatewayInfo } from "@/lib/midtrans";
import { todayRangeWib } from "@/lib/time";
import PosClient from "./PosClient";
import { toNum } from "@/lib/money";
import { packageOptionNames } from "@/lib/item-options";

export const dynamic = "force-dynamic";

export default async function PosPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "pos")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const { start: startOfDay } = todayRangeWib();

  const [categories, menus, tables, promos, customers, vouchers, shift, closedShifts, openOrders, soldGroups, recentPaidOrders, staff] = await Promise.all([
    prisma.category.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.menuItem.findMany({
      where: { isActive: true },
      include: {
        branchItems: { where: { branchId: branch.id } },
        packageGroups: { include: { options: { include: { component: { select: { id: true, name: true } } } } } },
      },
      orderBy: { name: "asc" },
    }),
    prisma.diningTable.findMany({ where: { branchId: branch.id }, orderBy: { code: "asc" } }),
    prisma.promotion.findMany({
      where: { isActive: true, OR: [{ branchId: null }, { branchId: branch.id }] },
      orderBy: { createdAt: "desc" },
    }),
    prisma.customer.findMany({ orderBy: { name: "asc" }, take: 100 }),
    prisma.voucher.findMany({ where: { isRedeemed: false }, orderBy: { createdAt: "desc" } }),
    prisma.shift.findFirst({ where: { branchId: branch.id, userId: user.id, status: "OPEN" }, orderBy: { openedAt: "desc" } }),
    prisma.shift.findMany({
      where: { branchId: branch.id, status: "CLOSED" },
      orderBy: { closedAt: "desc" },
      take: 6,
      include: { user: { select: { name: true } }, orders: { where: { paymentStatus: "PAID" }, select: { total: true } } },
    }),
    prisma.order.findMany({
      where: { branchId: branch.id, paymentStatus: "UNPAID", status: { in: ["PENDING", "PREPARING", "READY"] } },
      orderBy: { createdAt: "desc" },
      include: { items: true, table: { select: { name: true } } },
    }),
    prisma.orderItem.groupBy({
      by: ["menuItemId"],
      where: { order: { branchId: branch.id, createdAt: { gte: startOfDay }, status: { not: "CANCELLED" } } },
      _sum: { qty: true },
    }),
    prisma.order.findMany({
      where: { branchId: branch.id, paymentStatus: "PAID" },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      take: 20,
      select: { id: true, orderNo: true, total: true, paidAt: true },
    }),
    prisma.user.findMany({
      where: { isActive: true, role: { in: ["KASIR", "ADMIN_POS", "SUPER_ADMIN"] }, OR: [{ branchId: branch.id }, { branchId: null }] },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const soldToday: Record<string, number> = {};
  for (const g of soldGroups) if (g.menuItemId) soldToday[g.menuItemId] = g._sum.qty || 0;

  const catalog = categories.map((c) => ({
    id: c.id,
    name: c.name,
    items: menus
      .filter((m) => m.categoryId === c.id)
      .map((m) => {
        const bi = m.branchItems[0];
        return {
          id: m.id,
          name: m.name,
          description: m.description,
          categoryId: m.categoryId,
          price: toNum(bi?.price ?? m.price),
          isPackage: m.isPackage,
          icon: m.icon,
          color: m.color,
          dailyStockLimit: bi?.dailyStockLimit ?? m.dailyStockLimit ?? null,
          soldToday: soldToday[m.id] || 0,
          packageGroups: m.packageGroups.map((g) => ({
            id: g.id,
            name: g.name,
            minSelect: g.minSelect,
            maxSelect: g.maxSelect,
            options: g.options.map((o) => ({ menuItemId: o.componentId, name: o.component.name, extraPrice: toNum(o.extraPrice) })),
          })),
        };
      }),
  }));

  return (
    <PosClient
      branch={{ id: branch.id, name: branch.name, code: branch.code, taxRate: branch.taxRate, serviceRate: branch.serviceRate }}
      user={{ id: user.id, name: user.name, role: user.role }}
      catalog={catalog}
      tables={tables.map((t) => ({ id: t.id, code: t.code, name: t.name, capacity: t.capacity, area: t.area, status: t.status, groupCode: t.groupCode }))}
      promos={promos.map((p) => ({ id: p.id, name: p.name, type: p.type, value: toNum(p.value), minPurchase: toNum(p.minPurchase), channel: p.channel }))}
      customers={customers.map((c) => ({ id: c.id, name: c.name, phone: c.phone, points: c.points, tier: c.tier }))}
      vouchers={vouchers.map((v) => ({ code: v.code, name: v.name, discountType: v.discountType, value: toNum(v.value), customerId: v.customerId }))}
      shift={shift ? { id: shift.id, openedAt: shift.openedAt.toISOString(), openingCash: toNum(shift.openingCash), terminal: shift.terminal } : null}
      staff={staff.map((s) => ({ id: s.id, name: s.name, role: s.role }))}
      closedShifts={closedShifts.map((s) => ({
        id: s.id,
        closedAt: s.closedAt?.toISOString() || null,
        openedAt: s.openedAt.toISOString(),
        user: s.user.name,
        terminal: s.terminal,
        openingCash: toNum(s.openingCash),
        closingCash: s.closingCash == null ? null : toNum(s.closingCash),
        expectedCash: s.expectedCash == null ? null : toNum(s.expectedCash),
        difference: s.difference == null ? null : toNum(s.difference),
        orderCount: s.orders.length,
        salesTotal: s.orders.reduce((a, o) => a + toNum(o.total), 0),
      }))}
      gateway={publicGatewayInfo()}
      recentPaidOrders={recentPaidOrders.map((o) => ({ id: o.id, orderNo: o.orderNo, total: toNum(o.total), paidAt: o.paidAt ? o.paidAt.toISOString() : null }))}
      openOrders={openOrders.map((o) => ({
        id: o.id,
        orderNo: o.orderNo,
        tableId: o.tableId,
        tableName: o.table?.name || null,
        customerName: o.customerName,
        channel: o.channel,
        status: o.status,
        notes: o.notes,
        subtotal: toNum(o.subtotal),
        discountTotal: toNum(o.discountTotal),
        serviceCharge: toNum(o.serviceCharge),
        tax: toNum(o.tax),
        total: toNum(o.total),
        createdAt: o.createdAt.toISOString(),
        items: o.items.map((i) => ({
          id: i.id,
          name: i.name,
          qty: i.qty,
          unitPrice: toNum(i.unitPrice),
          lineTotal: toNum(i.lineTotal),
          notes: i.notes,
          station: i.station,
          options: packageOptionNames(i.packageOptions),
        })),
      }))}
    />
  );
}
