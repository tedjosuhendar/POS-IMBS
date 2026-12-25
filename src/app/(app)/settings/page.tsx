import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getBranches } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import SettingsClient from "./SettingsClient";
import { toNum } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "settings")) redirect("/dashboard");

  const canManage = user.role === "SUPER_ADMIN";
  type UserRow = { id: string; name: string; email: string; role: string; isActive: boolean; branch: { name: string } | null };
  const [branches, users, categories, menus, promos] = await Promise.all([
    getBranches(),
    // Daftar pengguna hanya untuk Super Admin; Admin POS tidak perlu menerima data ini.
    canManage ? prisma.user.findMany({ orderBy: { createdAt: "asc" }, include: { branch: { select: { name: true } } } }) : Promise.resolve([] as UserRow[]),
    prisma.category.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.menuItem.findMany({ orderBy: [{ categoryId: "asc" }, { name: "asc" }], include: { category: { select: { name: true } } } }),
    prisma.promotion.findMany({ orderBy: { createdAt: "desc" } }),
  ]);

  return (
    <SettingsClient
      canManage={canManage}
      branches={branches.map((b) => ({ id: b.id, code: b.code, name: b.name, type: b.type, address: b.address, phone: b.phone, taxRate: b.taxRate, serviceRate: b.serviceRate }))}
      users={users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, branchName: u.branch?.name || "Semua cabang" }))}
      categories={categories.map((c) => ({ id: c.id, name: c.name }))}
      menus={menus.map((m) => ({ id: m.id, sku: m.sku, name: m.name, categoryName: m.category.name, station: m.station, price: toNum(m.price), isActive: m.isActive, dailyStockLimit: m.dailyStockLimit, isPackage: m.isPackage }))}
      promos={promos.map((p) => ({ id: p.id, name: p.name, type: p.type, value: toNum(p.value), minPurchase: toNum(p.minPurchase), channel: p.channel, branchId: p.branchId, freeItemId: p.freeItemId, isActive: p.isActive }))}
    />
  );
}
