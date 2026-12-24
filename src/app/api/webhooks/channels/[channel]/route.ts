import { createHmac } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { errorResponse, fail, ok, str } from "@/lib/api";
import { safeEqual } from "@/lib/auth";
import { createOrderCore } from "@/lib/orders";
import { logAudit } from "@/lib/audit";

const CHANNEL_MAP: Record<string, { code: string; env: string }> = {
  GOFOOD: { code: "GOFOOD", env: "GOFOOD_WEBHOOK_SECRET" },
  GRABFOOD: { code: "GRABFOOD", env: "GRABFOOD_WEBHOOK_SECRET" },
  SHOPEEFOOD: { code: "SHOPEEFOOD", env: "SHOPEEFOOD_WEBHOOK_SECRET" },
};

function channelSecret(envName: string) {
  const specific = (process.env[envName] || "").trim();
  const shared = (process.env.CHANNEL_WEBHOOK_SECRET || "").trim();
  if (specific) return specific;
  if (shared) return shared;
  // Rahasia pengembangan hanya untuk non-produksi.
  return process.env.NODE_ENV === "production" ? "" : "imbs-channel-dev-secret";
}

type IncomingItem = { sku?: string; qty?: number; notes?: string };

/**
 * Webhook pesanan dari platform delivery (GoFood/GrabFood/ShopeeFood).
 * Pesanan platform sudah dibayar di muka: dicatat PAID dengan pembayaran kanal (masuk Bank).
 * Keaslian dicek lewat HMAC-SHA256 raw body di header `x-channel-signature`.
 */
export async function POST(req: Request, ctx: { params: Promise<{ channel: string }> }) {
  try {
    const { channel: rawChannel } = await ctx.params;
    const info = CHANNEL_MAP[str(rawChannel).toUpperCase()];
    if (!info) return fail("Kanal tidak dikenal", 404);
    const secret = channelSecret(info.env);
    if (!secret) return fail("Webhook kanal belum dikonfigurasi", 404);

    const raw = await req.text();
    const signature = (req.headers.get("x-channel-signature") || "").trim().toLowerCase();
    const expected = createHmac("sha256", secret).update(raw).digest("hex");
    if (!signature || !safeEqual(expected, signature)) return fail("Signature tidak valid", 401);

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("Payload tidak valid", 400);
      body = parsed as Record<string, unknown>;
    } catch {
      return fail("Payload tidak valid", 400);
    }

    const externalOrderId = str(body.externalOrderId);
    const branchCode = str(body.branchCode).toUpperCase();
    if (!externalOrderId || !branchCode) throw new Error("externalOrderId dan branchCode wajib diisi");
    const items = (Array.isArray(body.items) ? body.items : []) as IncomingItem[];
    if (items.length === 0) throw new Error("Pesanan platform tidak berisi item");

    const idempotencyKey = `CH-${info.code}-${externalOrderId}`;
    const existing = await prisma.order.findUnique({ where: { idempotencyKey } });
    if (existing) return ok({ ok: true, duplicate: true, order: { id: existing.id, orderNo: existing.orderNo } });

    const branch = await prisma.branch.findUnique({ where: { code: branchCode } });
    if (!branch || !branch.isActive) throw new Error("Cabang untuk pesanan platform tidak ditemukan");

    const skus = items.map((i) => str(i.sku).toUpperCase()).filter(Boolean);
    const menus = await prisma.menuItem.findMany({ where: { sku: { in: skus }, isActive: true } });
    const bySku = new Map(menus.map((m) => [m.sku.toUpperCase(), m]));
    const mapped = items.map((i) => {
      const menu = bySku.get(str(i.sku).toUpperCase());
      if (!menu) throw new Error(`SKU ${str(i.sku) || "(kosong)"} tidak ditemukan di katalog`);
      return { menuItemId: menu.id, qty: Math.max(1, Math.floor(Number(i.qty) || 1)), notes: str(i.notes) || null };
    });

    const { order } = await prisma.$transaction(
      (tx) =>
        createOrderCore(tx, {
          branchId: branch.id,
          channel: info.code,
          orderType: "DELIVERY",
          customerName: str(body.customerName) || `Tamu ${info.code}`,
          notes: str(body.notes) || null,
          items: mapped,
          autoPayMethod: info.code,
          idempotencyKey,
          skipFraud: true,
          statusOverride: "PENDING",
        }),
      { timeout: 20000 }
    );
    await logAudit(prisma, {
      userName: `webhook:${info.code}`,
      branchId: branch.id,
      action: "CHANNEL_ORDER",
      entity: "Order",
      entityId: order.id,
      detail: { externalOrderId, channel: info.code, total: order.total },
    });
    return ok({ ok: true, duplicate: false, order: { id: order.id, orderNo: order.orderNo, total: order.total } });
  } catch (e) {
    return errorResponse(e);
  }
}
