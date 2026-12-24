import { prisma } from "@/lib/prisma";
import { errorResponse, fail, guard, ok, str } from "@/lib/api";
import { hashPassword } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/access";
import { BRANCH_LOCKED_ROLES } from "@/lib/branch";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  const { user: actor, error } = await guard("settings");
  if (error) return error;
  // Pembuatan pengguna hanya oleh Super Admin agar Admin POS tidak bisa menaikkan hak akses.
  if (actor.role !== "SUPER_ADMIN") return fail("Hanya Super Admin yang bisa menambah pengguna", 403);
  try {
    const body = await req.json();
    const name = str(body.name);
    const email = str(body.email).toLowerCase();
    const role = str(body.role);
    const pin = str(body.pin);
    const password = str(body.password) || "demo1234";
    if (!name || !email || !ROLE_LABEL[role]) throw new Error("Nama, email, dan peran wajib diisi");
    if (!/^\d{4}$/.test(pin)) throw new Error("PIN harus 4 digit angka");
    if (password.length < 6) throw new Error("Kata sandi minimal 6 karakter");
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new Error("Email sudah terdaftar");
    const branchId = str(body.branchId) || null;
    if (branchId && !(await prisma.branch.findUnique({ where: { id: branchId } }))) throw new Error("Cabang tidak ditemukan");
    if (BRANCH_LOCKED_ROLES.includes(role) && !branchId) throw new Error("Cabang wajib dipilih untuk peran Kasir, Dapur, dan Gudang");
    const user = await prisma.user.create({
      data: { name, email, role, pin, passwordHash: hashPassword(password), branchId },
    });
    await logAudit(prisma, {
      userId: actor.id,
      userName: actor.name,
      branchId,
      action: "USER_CREATE",
      entity: "User",
      entityId: user.id,
      detail: { email, role, branchId },
    });
    return ok({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (e) {
    return errorResponse(e);
  }
}
