import { createHash } from "crypto";
import { safeEqual } from "./auth";

/**
 * Klien Midtrans Core API (QRIS + Virtual Account).
 * Mode simulasi tetap dipakai bila PAYMENT_GATEWAY bukan "midtrans" atau server key kosong.
 */

export type GatewayMode = "simulate" | "sandbox" | "production";
export type GatewayMethod = "QRIS" | "VA" | "GOPAY" | "SHOPEEPAY";

export const EWALLET_METHODS: { code: string; label: string }[] = [
  { code: "GOPAY", label: "GoPay" },
  { code: "SHOPEEPAY", label: "ShopeePay" },
];

/** Metode yang diproses lewat gateway saat gateway aktif. */
export function getGatewayInfoMethods(cfg: GatewayConfig = getGatewayConfig()) {
  return cfg.enabled ? ["QRIS", "VA", ...EWALLET_METHODS.map((m) => m.code)] : [];
}
export type PaymentState = "PAID" | "PENDING" | "EXPIRED" | "FAILED" | "IGNORED";

export const VA_BANKS: { code: string; label: string }[] = [
  { code: "bca", label: "BCA" },
  { code: "bni", label: "BNI" },
  { code: "bri", label: "BRI" },
  { code: "permata", label: "Permata" },
];

export type GatewayConfig = {
  enabled: boolean;
  provider: "midtrans" | "simulate";
  /** "simulate" | "sandbox" | "production" */
  mode: GatewayMode;
  serverKey: string;
  clientKey: string;
  signatureKey: string;
  baseUrl: string;
  qrAcquirer: string;
  banks: string[];
  /** URL kembali ke aplikasi setelah bayar GoPay/ShopeePay (shopeepay.callback_url wajib diisi). */
  callbackUrl: string;
};

/** originOpsional = origin aplikasi dari request; dipakai untuk callback_url bila env tidak diisi. */
export function getGatewayConfig(origin?: string | null): GatewayConfig {
  const serverKey = (process.env.MIDTRANS_SERVER_KEY || "").trim();
  const production = process.env.MIDTRANS_IS_PRODUCTION === "true";
  const wanted = (process.env.PAYMENT_GATEWAY || "").trim().toLowerCase() === "midtrans";
  const enabled = wanted && serverKey.length > 0;
  const banks = (process.env.MIDTRANS_VA_BANKS || "bca,bni,bri,permata")
    .split(",")
    .map((b) => b.trim().toLowerCase())
    .filter((b) => VA_BANKS.some((x) => x.code === b));
  return {
    enabled,
    provider: enabled ? "midtrans" : "simulate",
    mode: enabled ? (production ? "production" : "sandbox") : "simulate",
    serverKey,
    clientKey: (process.env.MIDTRANS_CLIENT_KEY || "").trim(),
    signatureKey: (process.env.MIDTRANS_SIGNATURE_SECRET_KEY || "").trim() || serverKey,
    baseUrl: (process.env.MIDTRANS_API_BASE || (production ? "https://api.midtrans.com" : "https://api.sandbox.midtrans.com")).replace(/\/+$/, ""),
    qrAcquirer: (process.env.MIDTRANS_QR_ACQUIRER || "gopay").trim(),
    banks: banks.length ? banks : ["bca", "bni", "bri", "permata"],
    callbackUrl: (process.env.MIDTRANS_CALLBACK_URL || "").trim() || (origin ? `${origin.replace(/\/+$/, "")}/pos` : ""),
  };
}

/** Data aman untuk dikirim ke browser (tanpa kunci rahasia). */
export function publicGatewayInfo(cfg: GatewayConfig = getGatewayConfig()) {
  return { enabled: cfg.enabled, provider: cfg.provider, mode: cfg.mode, banks: cfg.banks };
}

type MidtransResponse = Record<string, unknown> & { status_code?: string; status_message?: string };

type CallResult = { ok: boolean; httpStatus: number; data: MidtransResponse; error?: string };

function errorMessage(data: MidtransResponse, fallback: string) {
  const msg = typeof data.status_message === "string" && data.status_message ? data.status_message : "";
  const code = typeof data.status_code === "string" ? data.status_code : "";
  if (msg) return `${fallback}: ${msg}${code ? ` (${code})` : ""}`;
  return fallback;
}

async function call(cfg: GatewayConfig, method: "GET" | "POST", path: string, body?: unknown, opts?: { acceptWithTransaction?: boolean }): Promise<CallResult> {
  const auth = Buffer.from(`${cfg.serverKey}:`).toString("base64");
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as MidtransResponse;
    const code = String(data.status_code ?? "");
    // Get Status API bisa mengembalikan status_code 201/202 untuk transaksi pending/expire; yang penting ada transaction_status.
    const ok = res.ok && (code === "" || code === "200" || code === "201" || (!!opts?.acceptWithTransaction && typeof data.transaction_status === "string"));
    if (!ok) console.warn(`[midtrans] ${method} ${path} gagal: http=${res.status} code=${code}`);
    return { ok, httpStatus: res.status, data, error: ok ? undefined : errorMessage(data, "Midtrans menolak permintaan") };
  } catch (e) {
    console.error(`[midtrans] ${method} ${path} error:`, e instanceof Error ? e.message : e);
    return { ok: false, httpStatus: 0, data: {}, error: "Tidak dapat terhubung ke Midtrans" };
  }
}

export function parseExpiry(payload: Record<string, unknown>): Date | null {
  // Format Midtrans: "2026-12-23 14:05:00" (WIB, GMT+7). QRIS memakai expire_time, VA memakai expiry_time.
  const raw =
    typeof payload.expiry_time === "string" ? payload.expiry_time : typeof payload.expire_time === "string" ? payload.expire_time : "";
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}+07:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function chargeQris(cfg: GatewayConfig, input: { orderId: string; amount: number; customerName?: string | null }) {
  const res = await call(cfg, "POST", "/v2/charge", {
    payment_type: "qris",
    transaction_details: { order_id: input.orderId, gross_amount: Math.round(input.amount) },
    ...(input.customerName ? { customer_details: { first_name: input.customerName.slice(0, 40) } } : {}),
    qris: { acquirer: cfg.qrAcquirer },
    custom_expiry: { expiry_duration: 15, unit: "minute" },
  });
  if (!res.ok) return { ok: false as const, error: res.error || "Gagal membuat QRIS" };
  const actions = Array.isArray(res.data.actions) ? (res.data.actions as { name?: string; url?: string }[]) : [];
  const qrAction =
    actions.find((a) => a.name === "generate-qr-code-v2" && typeof a.url === "string") ||
    actions.find((a) => a.name === "generate-qr-code" && typeof a.url === "string");
  return {
    ok: true as const,
    transactionId: typeof res.data.transaction_id === "string" ? res.data.transaction_id : null,
    qrUrl: qrAction?.url || null,
    expiryTime: parseExpiry(res.data),
  };
}

export async function chargeVa(cfg: GatewayConfig, input: { orderId: string; amount: number; bank: string; customerName?: string | null }) {
  const bank = input.bank.toLowerCase();
  const res = await call(cfg, "POST", "/v2/charge", {
    payment_type: "bank_transfer",
    transaction_details: { order_id: input.orderId, gross_amount: Math.round(input.amount) },
    ...(input.customerName ? { customer_details: { first_name: input.customerName.slice(0, 40) } } : {}),
    bank_transfer: { bank },
    custom_expiry: { expiry_duration: 60, unit: "minute" },
  });
  if (!res.ok) return { ok: false as const, error: res.error || "Gagal membuat virtual account" };
  const vaNumbers = Array.isArray(res.data.va_numbers) ? (res.data.va_numbers as { bank?: string; va_number?: string }[]) : [];
  const first = vaNumbers[0];
  const vaNumber = first?.va_number || (typeof res.data.permata_va_number === "string" ? res.data.permata_va_number : null);
  return {
    ok: true as const,
    transactionId: typeof res.data.transaction_id === "string" ? res.data.transaction_id : null,
    vaNumber,
    bank: first?.bank || bank,
    expiryTime: parseExpiry(res.data),
  };
}

/** Charge dompet digital (GoPay / ShopeePay) lewat Midtrans Core API: QR atau deeplink aplikasi. */
export async function chargeEwallet(cfg: GatewayConfig, input: { orderId: string; amount: number; channel: "gopay" | "shopeepay"; customerName?: string | null }) {
  const res = await call(cfg, "POST", "/v2/charge", {
    payment_type: input.channel,
    transaction_details: { order_id: input.orderId, gross_amount: Math.round(input.amount) },
    ...(input.customerName ? { customer_details: { first_name: input.customerName.slice(0, 40) } } : {}),
    // Objek gopay / shopeepay wajib menurut dokumentasi Midtrans; shopeepay.callback_url wajib diisi.
    ...(input.channel === "gopay"
      ? { gopay: { enable_callback: true, callback_url: cfg.callbackUrl } }
      : { shopeepay: { callback_url: cfg.callbackUrl } }),
    custom_expiry: { expiry_duration: 15, unit: "minute" },
  });
  if (!res.ok) return { ok: false as const, error: res.error || "Gagal membuat pembayaran dompet digital" };
  const actions = Array.isArray(res.data.actions) ? (res.data.actions as { name?: string; url?: string }[]) : [];
  const find = (names: string[]) => actions.find((a) => names.includes(a.name || "") && typeof a.url === "string");
  const qrAction = find(["generate-qr-code-v2", "generate-qr-code"]);
  const linkAction = find(["deeplink-redirect", "mobile-redirect"]);
  return {
    ok: true as const,
    transactionId: typeof res.data.transaction_id === "string" ? res.data.transaction_id : null,
    qrUrl: qrAction?.url || null,
    deeplinkUrl: linkAction?.url || null,
    expiryTime: parseExpiry(res.data),
  };
}

export async function getTransactionStatus(cfg: GatewayConfig, orderId: string) {
  return call(cfg, "GET", `/v2/${encodeURIComponent(orderId)}/status`, undefined, { acceptWithTransaction: true });
}

/** Refund penuh atau sebagian transaksi Midtrans yang sudah lunas. */
export async function refundTransaction(
  cfg: GatewayConfig,
  orderId: string,
  input: { amount?: number; reason?: string; refundKey: string }
) {
  if (!cfg.enabled) return { ok: false as const, error: "Gateway pembayaran belum aktif" };
  const res = await call(cfg, "POST", `/v2/${encodeURIComponent(orderId)}/refund`, {
    refund_key: input.refundKey,
    ...(input.amount !== undefined ? { amount: Math.round(input.amount) } : {}),
    ...(input.reason ? { reason: input.reason.slice(0, 200) } : {}),
  });
  if (!res.ok) return { ok: false as const, error: res.error || "Midtrans menolak refund", httpStatus: res.httpStatus };
  const rawAmount = res.data.refund_amount;
  const refundAmount = typeof rawAmount === "number" ? rawAmount : Number(rawAmount) || null;
  return {
    ok: true as const,
    refundKey: input.refundKey,
    refundAmount,
    transactionStatus: typeof res.data.transaction_status === "string" ? res.data.transaction_status : null,
  };
}

/** Membatalkan transaksi pending di Midtrans (best-effort; kegagalan tidak menggagalkan alur lokal). */
export async function cancelTransaction(cfg: GatewayConfig, orderId: string) {
  if (!cfg.enabled) return;
  const res = await call(cfg, "POST", `/v2/${encodeURIComponent(orderId)}/cancel`, {});
  if (!res.ok) console.warn(`[midtrans] cancel ${orderId} tidak berhasil: ${res.error || res.httpStatus}`);
}

/**
 * Verifikasi signature_key notifikasi Midtrans:
 * SHA512(order_id + status_code + gross_amount + SignatureSecretKey / ServerKey).
 * Nilai gross_amount dipakai persis seperti string pada payload.
 */
export function verifySignature(cfg: GatewayConfig, payload: Record<string, unknown>): boolean {
  const orderId = typeof payload.order_id === "string" ? payload.order_id : "";
  const statusCode = typeof payload.status_code === "string" ? payload.status_code : "";
  const gross = typeof payload.gross_amount === "string" ? payload.gross_amount : "";
  const sig = typeof payload.signature_key === "string" ? payload.signature_key : "";
  if (!orderId || !statusCode || !gross || !sig || !cfg.signatureKey) return false;
  const expected = createHash("sha512").update(`${orderId}${statusCode}${gross}${cfg.signatureKey}`).digest("hex");
  return safeEqual(expected, sig.toLowerCase());
}

export function signPayload(cfg: GatewayConfig, orderId: string, statusCode: string, grossAmount: string) {
  return createHash("sha512").update(`${orderId}${statusCode}${grossAmount}${cfg.signatureKey}`).digest("hex");
}

/** Memetakan status transaksi Midtrans ke status pembayaran lokal. */
export function mapTransactionState(payload: Record<string, unknown>): PaymentState {
  const ts = String(payload.transaction_status || "").toLowerCase();
  const fraud = String(payload.fraud_status || "accept").toLowerCase();
  if (ts === "settlement") return "PAID";
  if (ts === "capture") return fraud === "accept" || fraud === "" ? "PAID" : "PENDING";
  if (ts === "pending" || ts === "authorize") return "PENDING";
  if (ts === "expire") return "EXPIRED";
  if (ts === "deny" || ts === "cancel" || ts === "failure") return "FAILED";
  return "IGNORED";
}
