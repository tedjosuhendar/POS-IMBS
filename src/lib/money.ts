export const roundRp = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Nilai uang dari database (Decimal), string, atau number menjadi number biasa. */
export type MoneyLike = unknown;

export function toNum(v: MoneyLike, fallback = 0): number {
  if (v == null) return fallback;
  if (typeof v === "number" || typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  const obj = v as { toNumber?: () => number };
  const n = typeof obj.toNumber === "function" ? obj.toNumber() : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Satu tempat untuk pembulatan pajak & service charge pesanan.
 * PPN dihitung dari (subtotal bersih + service charge); total dibulatkan ke rupiah penuh.
 */
export function calcOrderAmounts(input: {
  subtotal: number;
  discount?: number;
  serviceRate?: number;
  taxRate?: number;
  dineIn?: boolean;
}) {
  const subtotal = roundRp(Math.max(0, input.subtotal));
  const discountTotal = roundRp(Math.min(subtotal, Math.max(0, input.discount || 0)));
  const netSubtotal = roundRp(subtotal - discountTotal);
  const serviceCharge = input.dineIn === false ? 0 : roundRp((netSubtotal * (input.serviceRate || 0)) / 100);
  const tax = roundRp((netSubtotal + serviceCharge) * ((input.taxRate || 0) / 100));
  const rawTotal = roundRp(netSubtotal + serviceCharge + tax);
  const total = Math.round(rawTotal);
  return { subtotal, discountTotal, netSubtotal, serviceCharge, tax, rounding: roundRp(total - rawTotal), total };
}

export function formatIDR(n: number, compact = false) {
  if (compact) {
    if (Math.abs(n) >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1).replace(".", ",")} M`;
    if (Math.abs(n) >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1).replace(".", ",")} jt`;
    if (Math.abs(n) >= 1_000) return `Rp ${(n / 1_000).toFixed(0)} rb`;
  }
  return "Rp " + Math.round(n).toLocaleString("id-ID");
}

export function formatNumber(n: number, digits = 2) {
  return Number(n.toFixed(digits)).toLocaleString("id-ID");
}

export function formatDate(d: Date | string, withTime = false) {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export function formatTime(d: Date | string) {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

export const PAYMENT_METHODS: { code: string; label: string; group: string }[] = [
  { code: "CASH", label: "Tunai", group: "Tunai" },
  { code: "QRIS", label: "QRIS", group: "Digital" },
  { code: "GOPAY", label: "GoPay", group: "Dompet digital" },
  { code: "OVO", label: "OVO", group: "Dompet digital" },
  { code: "DANA", label: "DANA", group: "Dompet digital" },
  { code: "LINK_AJA", label: "LinkAja", group: "Dompet digital" },
  { code: "SHOPEEPAY", label: "ShopeePay", group: "Dompet digital" },
  { code: "EDC", label: "Kartu / EDC", group: "Kartu" },
  { code: "VA", label: "Virtual Account", group: "Transfer" },
];

export const CHANNELS: Record<string, string> = {
  DINE_IN: "Dine-in",
  TAKEAWAY: "Takeaway",
  QR: "QR Order",
  KIOSK: "Kiosk",
  GOFOOD: "GoFood",
  GRABFOOD: "GrabFood",
  SHOPEEFOOD: "ShopeeFood",
};

export const ORDER_STATUS: Record<string, string> = {
  PENDING: "Antre",
  PREPARING: "Dimasak",
  READY: "Siap",
  COMPLETED: "Selesai",
  CANCELLED: "Batal",
};

import { dateKey as dateKeyWib, periodKey as periodKeyWib } from "./time";

/** Tanggal kalender WIB (YYYY-MM-DD). */
export function dateKey(d: Date) {
  return dateKeyWib(d);
}

/** Periode bulanan WIB (YYYY-MM). */
export function periodKey(d: Date) {
  return periodKeyWib(d);
}

export function pickNo(prefix: string) {
  const ymd = dateKeyWib(new Date()).slice(2).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "0");
  return `${prefix}-${ymd}-${rand}`;
}
