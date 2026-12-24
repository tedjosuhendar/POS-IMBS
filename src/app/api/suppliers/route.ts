import { prisma } from "@/lib/prisma";
import { errorResponse, guard, ok, str } from "@/lib/api";

export async function POST(req: Request) {
  const { error } = await guard(["purchasing", "settings"]);
  if (error) return error;
  try {
    const body = await req.json();
    const name = str(body.name);
    if (!name) throw new Error("Nama supplier wajib diisi");
    const supplier = await prisma.supplier.create({ data: { name, phone: str(body.phone) || null, email: str(body.email) || null, address: str(body.address) || null } });
    return ok({ supplier });
  } catch (e) {
    return errorResponse(e);
  }
}
