import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { roundRp } from "@/lib/money";

export async function POST(req: Request) {
  const { error } = await guard("settings");
  if (error) return error;
  try {
    const body = await req.json();
    const name = str(body.name);
    const categoryId = str(body.categoryId);
    const price = roundRp(num(body.price));
    if (!name || !categoryId) throw new Error("Nama dan kategori wajib diisi");
    if (price <= 0) throw new Error("Harga harus lebih dari 0");
    const sku = str(body.sku).toUpperCase() || `${name.slice(0, 2).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const menu = await prisma.menuItem.create({
      data: {
        sku,
        name,
        description: str(body.description) || null,
        price,
        categoryId,
        isPackage: !!body.isPackage,
        dailyStockLimit: body.dailyStockLimit ? Math.floor(num(body.dailyStockLimit)) : null,
        icon: str(body.icon) || "bowl",
        color: str(body.color) || "#C4C0DB",
      },
    });
    return ok({ menu });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request) {
  const { error } = await guard("settings");
  if (error) return error;
  try {
    const body = await req.json();
    const id = str(body.id);
    const data: { price?: number; dailyStockLimit?: number | null; isActive?: boolean; name?: string } = {};
    if (body.price !== undefined) {
      const price = roundRp(num(body.price));
      if (price <= 0) throw new Error("Harga harus lebih dari 0");
      data.price = price;
    }
    if (body.dailyStockLimit !== undefined) {
      const limit = body.dailyStockLimit === "" || body.dailyStockLimit === null ? null : Math.floor(num(body.dailyStockLimit));
      if (limit !== null && limit < 0) throw new Error("Batas stok harian tidak boleh negatif");
      data.dailyStockLimit = limit;
    }
    if (typeof body.isActive === "boolean") data.isActive = body.isActive;
    if (str(body.name)) data.name = str(body.name);
    const menu = await prisma.menuItem.update({ where: { id }, data });
    // Harga khusus cabang (template harga per kanal/cabang)
    if (body.branchId && body.branchPrice !== undefined) {
      const branchPrice = str(body.branchPrice) === "" ? null : roundRp(num(body.branchPrice));
      if (branchPrice !== null && branchPrice <= 0) throw new Error("Harga cabang harus lebih dari 0");
      if (!(await prisma.branch.findUnique({ where: { id: str(body.branchId) } }))) throw new Error("Cabang tidak ditemukan");
      await prisma.branchMenuItem.upsert({
        where: { branchId_menuItemId: { branchId: str(body.branchId), menuItemId: id } },
        update: { price: branchPrice },
        create: { branchId: str(body.branchId), menuItemId: id, price: branchPrice },
      });
    }
    return ok({ menu });
  } catch (e) {
    return errorResponse(e);
  }
}
