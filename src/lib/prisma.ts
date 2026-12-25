import { PrismaClient, Prisma } from "@prisma/client";

/**
 * Kolom uang disimpan sebagai Decimal(18,2) di PostgreSQL. Di batas aplikasi,
 * semua nilai Decimal diubah menjadi number biasa agar perhitungan, JSON, dan
 * komponen UI tetap memakai number. Pembulatan & pajak ada di src/lib/money.ts.
 */
function decimalToNumberResult() {
  const result: Record<string, Record<string, unknown>> = {};
  for (const model of Prisma.dmmf.datamodel.models) {
    const decimalFields = model.fields.filter((f) => f.type === "Decimal");
    if (decimalFields.length === 0) continue;
    const def: Record<string, unknown> = {};
    for (const field of decimalFields) {
      def[field.name] = {
        needs: { [field.name]: true },
        compute(obj: Record<string, unknown>) {
          const value = obj[field.name];
          return value == null ? null : Number(value);
        },
      };
    }
    result[model.name.charAt(0).toLowerCase() + model.name.slice(1)] = def;
  }
  return result;
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const baseClient = () =>
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  (baseClient().$extends({ result: decimalToNumberResult() as never }) as unknown as PrismaClient);

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
