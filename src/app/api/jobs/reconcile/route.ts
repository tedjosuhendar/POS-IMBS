import { errorResponse, ok } from "@/lib/api";
import { authorizeJob } from "@/lib/jobs-auth";
import { reconcilePayments } from "@/lib/reconcile";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";

/** Tugas terjadwal: cek ulang pembayaran gateway yang belum lunas dan tandai selisih. */
export async function POST(req: Request) {
  const auth = await authorizeJob(req);
  if (!auth.ok) return auth.error;
  try {
    const result = await reconcilePayments();
    await logAudit(prisma, {
      action: "PAYMENT_RECONCILE",
      entity: "Payment",
      detail: { ...result, via: auth.via },
    });
    return ok(result);
  } catch (e) {
    return errorResponse(e);
  }
}
