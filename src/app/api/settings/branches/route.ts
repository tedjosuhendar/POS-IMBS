import { prisma } from "@/lib/prisma";
import { errorResponse, fail, guard, num, ok, str } from "@/lib/api";

function rate(v: unknown, fallback: number) {
  const n = num(v, fallback);
  if (n < 0 || n > 100) throw new Error("Tarif pajak dan service harus 0–100%");
  return n;
}

export async function POST(req: Request) {
  const { user, error } = await guard("settings");
  if (error) return error;
  if (user.role !== "SUPER_ADMIN") return fail("Hanya Super Admin yang bisa menambah cabang", 403);
  try {
    const body = await req.json();
    const name = str(body.name);
    const code = str(body.code).toUpperCase();
    if (!name || !code) throw new Error("Nama dan kode cabang wajib diisi");
    if (!/^[A-Z0-9_-]{2,12}$/.test(code)) throw new Error("Kode cabang 2–12 karakter huruf/angka");
    const branch = await prisma.branch.create({
      data: {
        code,
        name,
        type: str(body.type) || "OUTLET",
        address: str(body.address) || null,
        phone: str(body.phone) || null,
        taxRate: rate(body.taxRate, 11),
        serviceRate: rate(body.serviceRate, 5),
      },
    });
    return ok({ branch });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request) {
  const { user, error } = await guard("settings");
  if (error) return error;
  if (user.role !== "SUPER_ADMIN") return fail("Hanya Super Admin yang bisa mengubah cabang", 403);
  try {
    const body = await req.json();
    const id = str(body.id);
    if (!id) throw new Error("ID cabang wajib diisi");
    const branch = await prisma.branch.update({
      where: { id },
      data: {
        ...(body.name ? { name: str(body.name) } : {}),
        ...(body.address !== undefined ? { address: str(body.address) || null } : {}),
        ...(body.phone !== undefined ? { phone: str(body.phone) || null } : {}),
        ...(body.taxRate !== undefined ? { taxRate: rate(body.taxRate, 11) } : {}),
        ...(body.serviceRate !== undefined ? { serviceRate: rate(body.serviceRate, 5) } : {}),
      },
    });
    return ok({ branch });
  } catch (e) {
    return errorResponse(e);
  }
}
