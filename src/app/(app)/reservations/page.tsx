import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import ReservationsClient from "./ReservationsClient";

export const dynamic = "force-dynamic";

export default async function ReservationsPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "reservations")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const [reservations, tables] = await Promise.all([
    prisma.reservation.findMany({
      where: { branchId: branch.id },
      orderBy: { dateTime: "desc" },
      take: 30,
      include: { table: { select: { name: true } }, user: { select: { name: true } } },
    }),
    prisma.diningTable.findMany({ where: { branchId: branch.id }, orderBy: { code: "asc" } }),
  ]);

  return (
    <ReservationsClient
      branch={{ id: branch.id, name: branch.name }}
      tables={tables.map((t) => ({ id: t.id, name: t.name, capacity: t.capacity, area: t.area, status: t.status }))}
      reservations={reservations.map((r) => ({
        id: r.id,
        customerName: r.customerName,
        phone: r.phone,
        pax: r.pax,
        dateTime: r.dateTime.toISOString(),
        status: r.status,
        notes: r.notes,
        tableName: r.table?.name || null,
        staffName: r.user?.name || null,
      }))}
    />
  );
}
