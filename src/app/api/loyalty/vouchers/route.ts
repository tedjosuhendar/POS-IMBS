import { prisma } from "@/lib/prisma";
import { errorResponse, guard, num, ok, str } from "@/lib/api";

// Tukar poin pelanggan menjadi voucher (voucher dipakai saat pembayaran di POS)
export async function POST(req: Request) {
  const { error } = await guard("loyalty");
  if (error) return error;
  try {
    const body = await req.json();
    const customerId = str(body.customerId);
    const name = str(body.name);
    const discountType = str(body.discountType) === "PERCENT" ? "PERCENT" : "AMOUNT";
    const value = num(body.value);
    const pointsCost = Math.max(0, Math.floor(num(body.pointsCost)));
    if (!customerId || !name) throw new Error("Pelanggan dan nama voucher wajib diisi");
    if (value <= 0) throw new Error("Nilai voucher harus lebih dari 0");
    if (discountType === "PERCENT" && value > 100) throw new Error("Diskon persen maksimal 100");

    const voucher = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });
      if (customer.points < pointsCost) throw new Error(`Poin tidak cukup. Poin pelanggan ${customer.points}, butuh ${pointsCost}`);
      const code = `${name.split(" ")[0].toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "VCR"}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const created = await tx.voucher.create({
        data: { code, name, discountType, value, pointsCost, customerId },
      });
      await tx.customer.update({ where: { id: customer.id }, data: { points: { decrement: pointsCost } } });
      return created;
    });
    return ok({ voucher });
  } catch (e) {
    return errorResponse(e);
  }
}
