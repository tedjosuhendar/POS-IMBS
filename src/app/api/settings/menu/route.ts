import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { roundRp } from "@/lib/money";
import { logAudit } from "@/lib/audit";
import { STATIONS } from "@/lib/escpos";

const STATION_VALUES = new Set<string>(STATIONS.map((s) => s.value));

function stationValue(v: unknown) {
  const station = str(v).toUpperCase();
  if (!station) return "";
  if (!STATION_VALUES.has(station)) throw new Error("Stasiun cetak harus KITCHEN, BAR, atau BOTH");
  return station;
}

export async function POST(req: Request) {
  const { user, error } = await guard("settings");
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
        station: stationValue(body.station) || "KITCHEN",
        isPackage: !!body.isPackage,
        dailyStockLimit: body.dailyStockLimit ? Math.floor(num(body.dailyStockLimit)) : null,
        icon: str(body.icon) || "bowl",
        color: str(body.color) || "#C4C0DB",
      },
    });
    await logAudit(prisma, { userId: user.id, userName: user.name, action: "MENU_CREATE", entity: "MenuItem", entityId: menu.id, detail: { name, sku, price, station: menu.station } });
    return ok({ menu });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request) {
  const { user, error } = await guard("settings");
  if (error) return error;
  try {
    const body = await req.json();
    const id = str(body.id);
    const data: { price?: number; dailyStockLimit?: number | null; isActive?: boolean; name?: string; station?: string } = {};
    if (body.station !== undefined) {
      const station = stationValue(body.station);
      if (!station) throw new Error("Stasiun cetak wajib dipilih");
      data.station = station;
    }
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
    const before = await prisma.menuItem.findUnique({ where: { id } });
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
    await logAudit(prisma, {
      userId: user.id,
      userName: user.name,
      action: "MENU_UPDATE",
      entity: "MenuItem",
      entityId: menu.id,
      detail: { name: menu.name, priceBefore: before?.price, priceAfter: menu.price, isActive: menu.isActive, station: menu.station, ...(body.branchPrice !== undefined ? { branchId: str(body.branchId), branchPrice: body.branchPrice } : {}) },
    });
    return ok({ menu });
  } catch (e) {
    return errorResponse(e);
  }
}
