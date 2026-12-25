import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import LoyaltyClient from "./LoyaltyClient";
import { toNum } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function LoyaltyPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "loyalty")) redirect("/dashboard");

  const [customers, vouchers] = await Promise.all([
    prisma.customer.findMany({ orderBy: [{ points: "desc" }, { name: "asc" }], take: 50, include: { vouchers: { orderBy: { createdAt: "desc" } } } }),
    prisma.voucher.findMany({ orderBy: { createdAt: "desc" }, take: 30, include: { customer: { select: { name: true } } } }),
  ]);

  return (
    <LoyaltyClient
      customers={customers.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, points: c.points, tier: c.tier, joinedAt: c.joinedAt.toISOString(), voucherCount: c.vouchers.length }))}
      vouchers={vouchers.map((v) => ({ id: v.id, code: v.code, name: v.name, discountType: v.discountType, value: toNum(v.value), pointsCost: v.pointsCost, isRedeemed: v.isRedeemed, customerName: v.customer?.name || "Umum", createdAt: v.createdAt.toISOString() }))}
    />
  );
}
