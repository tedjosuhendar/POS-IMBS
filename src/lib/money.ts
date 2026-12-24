export const roundRp = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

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

export function dateKey(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function periodKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function pickNo(prefix: string) {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "0");
  return `${prefix}-${ymd}-${rand}`;
}
