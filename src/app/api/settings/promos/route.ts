import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";
import { roundRp } from "@/lib/money";
import { logAudit } from "@/lib/audit";

export async function POST(req: Request) {
  const { user, error } = await guard("settings");
  if (error) return error;
  try {
    const body = await req.json();
    const name = str(body.name);
    const type = str(body.type);
    if (!name || !["PERCENT", "AMOUNT", "FREE_ITEM"].includes(type)) throw new Error("Nama dan tipe promo wajib diisi");
    const value = roundRp(num(body.value));
    if (type === "PERCENT" && (value <= 0 || value > 100)) throw new Error("Diskon persen harus 1–100");
    if (type === "AMOUNT" && value <= 0) throw new Error("Potongan harus lebih dari 0");
    const freeItemId = type === "FREE_ITEM" ? str(body.freeItemId) : "";
    if (type === "FREE_ITEM" && !freeItemId) throw new Error("Pilih menu gratis untuk promo FREE_ITEM");
    const promo = await prisma.promotion.create({
      data: {
        name,
        type,
        value: type === "FREE_ITEM" ? 0 : value,
        minPurchase: roundRp(num(body.minPurchase)),
        freeItemId: freeItemId || null,
        branchId: str(body.branchId) || null,
        channel: str(body.channel) || null,
        isActive: true,
      },
    });
    await logAudit(prisma, { userId: user.id, userName: user.name, action: "PROMO_CREATE", entity: "Promotion", entityId: promo.id, detail: { name, type, value, branchId: promo.branchId, channel: promo.channel } });
    return ok({ promo });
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
    if (!id) throw new Error("ID promo wajib diisi");
    const promo = await prisma.promotion.update({ where: { id }, data: { isActive: !!body.isActive } });
    await logAudit(prisma, { userId: user.id, userName: user.name, action: "PROMO_UPDATE", entity: "Promotion", entityId: promo.id, detail: { name: promo.name, isActive: promo.isActive } });
    return ok({ promo });
  } catch (e) {
    return errorResponse(e);
  }
}
