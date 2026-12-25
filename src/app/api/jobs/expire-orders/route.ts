import { errorResponse, ok } from "@/lib/api";
import { authorizeJob } from "@/lib/jobs-auth";
import { expireUnpaidOrders } from "@/lib/order-expiry";

/** Membatalkan tagihan QR/kiosk/bill terbuka yang kedaluwarsa. Cocok untuk cron atau tombol admin. */
export async function POST(req: Request) {
  const auth = await authorizeJob(req);
  if (!auth.ok) return auth.error;
  try {
    const result = await expireUnpaidOrders();
    return ok(result);
  } catch (e) {
    return errorResponse(e);
  }
}
