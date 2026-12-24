import { prisma } from "@/lib/prisma";
import { errorResponse, guard, ok, str } from "@/lib/api";

export async function POST(req: Request) {
  const { error } = await guard("loyalty");
  if (error) return error;
  try {
    const body = await req.json();
    const name = str(body.name);
    const phone = str(body.phone);
    if (!name || !phone) throw new Error("Nama dan nomor telepon wajib diisi");
    const existing = await prisma.customer.findUnique({ where: { phone } });
    if (existing) throw new Error("Nomor telepon sudah terdaftar");
    const customer = await prisma.customer.create({ data: { name, phone, email: str(body.email) || null } });
    return ok({ customer });
  } catch (e) {
    return errorResponse(e);
  }
}
