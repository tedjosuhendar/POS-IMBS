import { cookies } from "next/headers";
import { prisma } from "./prisma";
import { BRANCH_COOKIE_NAME, SessionUser } from "./auth";

/** Peran yang terikat ke satu cabang. Peran lain boleh bekerja lintas cabang. */
export const BRANCH_LOCKED_ROLES = ["KASIR", "KITCHEN", "GUDANG"];

export async function getBranches() {
  return prisma.branch.findMany({ orderBy: [{ type: "asc" }, { name: "asc" }] });
}

type Branch = Awaited<ReturnType<typeof getBranches>>[number];

export function isBranchLocked(user: { role: string }) {
  return BRANCH_LOCKED_ROLES.includes(user.role);
}

/** Cabang yang boleh dipilih pengguna: hanya cabangnya sendiri untuk peran terkunci. */
export function accessibleBranches(branches: Branch[], user: { role: string; branchId: string | null }) {
  return isBranchLocked(user) ? branches.filter((b) => b.id === user.branchId) : branches;
}

function pickActive(branches: Branch[], user: { role: string; branchId: string | null }, selected?: string) {
  const own = user.branchId ? branches.find((b) => b.id === user.branchId) : undefined;
  const fallback = branches.find((b) => b.type === "OUTLET") || branches[0];
  // Pengguna yang terikat cabang tidak bisa berpindah cabang lewat cookie.
  if (isBranchLocked(user)) return own || fallback;
  return (selected ? branches.find((b) => b.id === selected) : null) || own || fallback;
}

/** Satu kali query cabang untuk layout dan halaman: semua cabang, cabang yang boleh dipilih, dan cabang aktif. */
export async function getBranchContext(user: SessionUser) {
  const [branches, store] = await Promise.all([getBranches(), cookies()]);
  const selected = store.get(BRANCH_COOKIE_NAME)?.value;
  return { branches, accessible: accessibleBranches(branches, user), active: pickActive(branches, user, selected) };
}

export async function getActiveBranch(user: SessionUser) {
  const { active } = await getBranchContext(user);
  return active;
}
