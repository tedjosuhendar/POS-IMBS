import { prisma } from "@/lib/prisma";
import { fail, ok } from "@/lib/api";
import { applyGatewayPayload } from "@/lib/gateway";
import { getGatewayConfig, verifySignature } from "@/lib/midtrans";

// Webhook / HTTP notification Midtrans (tanpa sesi; keaslian dicek lewat signature_key).
export async function POST(req: Request) {
  const cfg = getGatewayConfig();
  if (!cfg.enabled) return fail("Gateway pembayaran tidak aktif", 404);

  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("Payload tidak valid", 400);
    payload = parsed as Record<string, unknown>;
  } catch {
    return fail("Payload tidak valid", 400);
  }

  if (!verifySignature(cfg, payload)) {
    console.warn("[midtrans] webhook ditolak: signature tidak valid");
    return fail("Signature tidak valid", 401);
  }

  const orderId = typeof payload.order_id === "string" ? payload.order_id : "";
  const payment = await prisma.payment.findUnique({ where: { merchantOrderId: orderId } });
  if (!payment) {
    console.warn(`[midtrans] webhook untuk order_id tidak dikenal: ${orderId}`);
    return ok({ ok: true, ignored: true });
  }

  try {
    const result = await applyGatewayPayload(payment.id, payload, "webhook");
    return ok({ ok: true, state: result.state });
  } catch (e) {
    console.error("[midtrans] gagal memproses webhook:", e instanceof Error ? e.message : e);
    return fail("Gagal memproses notifikasi", 500);
  }
}
