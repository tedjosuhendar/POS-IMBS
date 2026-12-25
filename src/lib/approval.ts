import type { Prisma, PrismaClient } from "@prisma/client";
import { safeEqual } from "./auth";

type Db = Prisma.TransactionClient | PrismaClient;

export type ManagerApprover = { id: string; name: string; email: string; role: string; branchId: string | null };

export const MANAGER_ROLES = ["SUPER_ADMIN", "ADMIN_POS"];

/**
 * Mencari manajer aktif yang berwenang untuk cabang transaksi berdasarkan PIN 4 digit.
 * Super Admin berlaku untuk semua cabang; Admin POS hanya cabangnya sendiri (atau semua bila tanpa cabang).
 */
export async function findManagerByPin(db: Db, pin: string, branchId: string): Promise<ManagerApprover | null> {
  if (!/^\d{4}$/.test(pin)) return null;
  const managers = await db.user.findMany({
    where: { isActive: true, role: { in: MANAGER_ROLES } },
    select: { id: true, name: true, email: true, role: true, branchId: true, pin: true },
  });
  const match = managers.find((m) => {
    if (m.role !== "SUPER_ADMIN" && m.branchId && m.branchId !== branchId) return false;
    return safeEqual(m.pin, pin);
  });
  if (!match) return null;
  return { id: match.id, name: match.name, email: match.email, role: match.role, branchId: match.branchId };
}
