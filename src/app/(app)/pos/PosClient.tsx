"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Coffee,
  Leaf,
  Martini,
  BowlFood,
  Flame,
  Cookie,
  Package,
  MagnifyingGlass,
  Plus,
  Minus,
  Trash,
  X,
  Printer,
  WifiHigh,
  WifiSlash,
  ArrowClockwise,
  LinkSimple,
  Scissors,
  ClockCounterClockwise,
  PlayCircle,
  StopCircle,
  Receipt,
  CheckCircle,
  WarningCircle,
  CreditCard,
  Bank,
  Wallet,
  QrCode,
  UsersThree,
} from "@phosphor-icons/react";
import { CHANNELS, formatIDR, formatDate, formatTime, PAYMENT_METHODS } from "@/lib/money";
import {
  buildBillEscPos,
  buildReceiptEscPos,
  buildShiftReportEscPos,
  buildTicketForTarget,
  PAPER_WIDTHS,
  PRINT_TARGETS,
  targetItemLabel,
  type EscShiftReport,
  type PaperWidth,
  type PrintTarget,
} from "@/lib/escpos";
import { pairUsbPrinter, sendEscPos, printerErrorMessage, hasUsbPrinter, savedPaperWidth, rememberPaperWidth } from "@/lib/escpos-web";
import { packageOptionNames } from "@/lib/item-options";
import { Badge, badgeTone } from "@/components/ui";

const GW_METHODS = ["QRIS", "VA", "GOPAY", "SHOPEEPAY"];
const isGatewayMethod = (enabled: boolean, method: string) => enabled && GW_METHODS.includes(method);

type MenuOption = { menuItemId: string; name: string; extraPrice: number };
type PackageGroupData = { id: string; name: string; minSelect: number; maxSelect: number; options: MenuOption[] };
type CatalogItem = {
  id: string;
  name: string;
  description: string | null;
  categoryId: string;
  price: number;
  isPackage: boolean;
  icon: string;
  color: string;
  dailyStockLimit: number | null;
  soldToday: number;
  packageGroups: PackageGroupData[];
};
type CatalogCategory = { id: string; name: string; items: CatalogItem[] };
type TableData = { id: string; code: string; name: string; capacity: number; area: string; status: string; groupCode: string | null };
type PromoData = { id: string; name: string; type: string; value: number; minPurchase: number; channel: string | null };
type CustomerData = { id: string; name: string; phone: string; points: number; tier: string };
type VoucherData = { code: string; name: string; discountType: string; value: number; customerId: string | null };
type ShiftData = { id: string; openedAt: string; openingCash: number; terminal?: string | null };
type ClosedShift = {
  id: string;
  closedAt: string | null;
  openedAt: string;
  user: string;
  terminal?: string | null;
  openingCash: number;
  closingCash: number | null;
  expectedCash: number | null;
  difference: number | null;
  orderCount: number;
  salesTotal: number;
};
type ShiftReportData = {
  shiftId: string;
  title: "X" | "Z";
  branchName: string;
  userName: string;
  status: string;
  terminal: string | null;
  openedAt: string;
  closedAt: string | null;
  printedAt: string;
  openingCash: number;
  salesTotal: number;
  paidOrders: number;
  discounts: number;
  serviceCharge: number;
  tax: number;
  voids: number;
  voidTotal: number;
  refundsTotal: number;
  cashSales: number;
  cashRefunds: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  closingCash: number | null;
  difference: number | null;
  handoverFromName: string | null;
  payments: { method: string; label: string; amount: number; count: number }[];
  cashMoves: { id: string; kind: "IN" | "OUT"; category: string; amount: number; note: string | null; at: string }[];
};
type OpenOrder = {
  id: string;
  orderNo: string;
  tableId: string | null;
  tableName: string | null;
  customerName: string | null;
  channel: string;
  status: string;
  notes: string | null;
  subtotal: number;
  discountTotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
  createdAt: string;
  items: { id: string; name: string; qty: number; unitPrice: number; lineTotal: number; notes: string | null; station: string; options: string[] }[];
};
type CartLine = { key: string; menuItemId: string; name: string; price: number; qty: number; optionIds: string[]; optionNames: string[] };
type PaymentRow = { method: string; amount: number; reference?: string };
type ReceiptOrder = {
  orderNo: string;
  createdAt: string;
  table?: { name: string } | null;
  tableName?: string | null;
  customerName?: string | null;
  channel: string;
  status: string;
  paymentStatus: string;
  subtotal: number;
  discountTotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
  paidTotal: number;
  change: number;
  promotionName?: string | null;
  items: { name: string; qty: number; unitPrice: number; lineTotal: number; notes?: string | null; station?: string | null; packageOptions?: string | { name?: string }[] | null }[];
  payments: { method: string; amount: number; reference?: string | null }[];
};
type QueuedOrder = { id: string; label: string; payload: Record<string, unknown> };
type GatewayInfo = { enabled: boolean; provider: string; mode: string; banks: string[] };
type GatewayPayment = {
  id: string;
  orderId: string;
  orderNo: string;
  method: string;
  amount: number;
  status: string;
  provider: string | null;
  transactionId: string | null;
  qrUrl: string | null;
  deeplinkUrl?: string | null;
  vaNumber: string | null;
  bank: string | null;
  expiryTime: string | null;
};

type Modal =
  | { type: "none" }
  | { type: "package"; item: CatalogItem }
  | { type: "pay"; target: { kind: "cart" } | { kind: "order"; order: OpenOrder } }
  | { type: "gateway"; payment: GatewayPayment }
  | { type: "receipt"; order: ReceiptOrder; branchName: string }
  | { type: "shift-open" }
  | { type: "shift-close" }
  | { type: "shifts" }
  | { type: "split"; order: OpenOrder }
  | { type: "void"; order: OpenOrder }
  | { type: "x-report" }
  | { type: "refund" }
  | { type: "link" };

const MENU_ICONS: Record<string, React.ComponentType<{ size?: number; weight?: "light"; className?: string }>> = {
  coffee: Coffee,
  leaf: Leaf,
  cup: Martini,
  bowl: BowlFood,
  flame: Flame,
  cookie: Cookie,
  package: Package,
};

const METHOD_ICONS: Record<string, React.ComponentType<{ size?: number; weight?: "light" }>> = {
  CASH: Wallet,
  QRIS: QrCode,
  EDC: CreditCard,
  VA: Bank,
};
const methodIcon = (m: string) => METHOD_ICONS[m] || Bank;

const QUEUE_KEY = "imbs_pos_queue_v1";

function newKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function printHtml(title: string, body: string) {
  const w = window.open("", "_blank", "width=400,height=680");
  if (!w) return;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
  <style>body{font-family:ui-monospace,Menlo,monospace;font-size:12px;color:#111;padding:16px;max-width:300px;margin:0 auto}
  h1{font-size:15px;margin:0 0 2px}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}
  .r{text-align:right}.line{border-top:1px dashed #888;margin:8px 0}.muted{color:#555}</style></head><body>${body}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 150);
}

function shiftReportToEsc(r: ShiftReportData): EscShiftReport {
  return {
    title: r.title,
    branchName: r.branchName,
    userName: r.userName,
    terminal: r.terminal,
    openedAtText: formatDate(r.openedAt, true),
    closedAtText: r.closedAt ? formatDate(r.closedAt, true) : null,
    printedAtText: formatDate(r.printedAt, true),
    handoverFromName: r.handoverFromName,
    openingCash: r.openingCash,
    salesTotal: r.salesTotal,
    paidOrders: r.paidOrders,
    discounts: r.discounts,
    serviceCharge: r.serviceCharge,
    tax: r.tax,
    voids: r.voids,
    voidTotal: r.voidTotal,
    cashSales: r.cashSales,
    cashRefunds: r.cashRefunds,
    cashIn: r.cashIn,
    cashOut: r.cashOut,
    expectedCash: r.expectedCash,
    closingCash: r.closingCash,
    difference: r.difference,
    payments: r.payments,
    cashMoves: r.cashMoves,
  };
}

function shiftReportHtml(r: ShiftReportData) {
  const row = (label: string, value: string) => `<tr><td>${label}</td><td class="r">${value}</td></tr>`;
  return `<h1>${r.branchName}</h1><div class="muted">Laporan ${r.title} shift · ${r.userName}${r.terminal ? ` · ${r.terminal}` : ""}</div><div class="line"></div>
    <table>
      ${row("Buka", formatDate(r.openedAt, true))}
      ${row("Tutup", r.closedAt ? formatDate(r.closedAt, true) : "(masih terbuka)")}
      ${r.handoverFromName ? row("Serah terima dari", r.handoverFromName) : ""}
      ${row("Transaksi", String(r.paidOrders))}
      ${row("Penjualan", formatIDR(r.salesTotal))}
      ${row("Diskon", `-${formatIDR(r.discounts)}`)}
      ${row("Service", formatIDR(r.serviceCharge))}
      ${row("PPN", formatIDR(r.tax))}
    </table><div class="line"></div>
    <table>${r.payments.length ? r.payments.map((p) => row(`${p.label} (${p.count})`, formatIDR(p.amount))).join("") : row("Pembayaran", "-")}</table>
    <div class="line"></div><table>
      ${row("Kas awal", formatIDR(r.openingCash))}
      ${row("Tunai masuk", formatIDR(r.cashSales))}
      ${r.cashRefunds ? row("Refund tunai", `-${formatIDR(r.cashRefunds)}`) : ""}
      ${r.cashMoves.map((m) => row(`${m.kind === "IN" ? "Kas masuk" : "Kas keluar"} ${m.category}`, `${m.kind === "IN" ? "+" : "-"}${formatIDR(m.amount)}`)).join("")}
      <tr><td><b>Kas seharusnya</b></td><td class="r"><b>${formatIDR(r.expectedCash)}</b></td></tr>
      ${r.closingCash != null ? row("Kas dihitung", formatIDR(r.closingCash)) : ""}
      ${r.difference != null ? row("Selisih", formatIDR(r.difference)) : ""}
      ${row("Void", `${r.voids}x (${formatIDR(r.voidTotal)})`)}
    </table>`;
}

async function outputShiftReport(report: ShiftReportData, width: PaperWidth) {
  if (hasUsbPrinter()) {
    try {
      await sendEscPos(buildShiftReportEscPos(shiftReportToEsc(report), width));
      return;
    } catch {
      /* kembali ke dialog cetak */
    }
  }
  printHtml(`Laporan ${report.title} shift`, shiftReportHtml(report));
}

type PrintableOrder = {
  branchName: string;
  orderNo: string;
  createdAt: string;
  channel: string;
  tableName?: string | null;
  customerName?: string | null;
  notes?: string | null;
  subtotal: number;
  discountTotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
  items: { name: string; qty: number; lineTotal: number; notes?: string | null; station?: string | null; options?: string[] }[];
};

function buildOrderBytes(order: PrintableOrder, target: PrintTarget, width: PaperWidth): Uint8Array | null {
  if (target === "BILL") {
    return buildBillEscPos(
      {
        branchName: order.branchName,
        orderNo: order.orderNo,
        dateText: formatDate(order.createdAt, true),
        tableText: order.tableName ? `Meja ${order.tableName}` : CHANNELS[order.channel] || order.channel,
        customerName: order.customerName,
        items: order.items.map((i) => ({ name: i.name, qty: i.qty, lineTotal: i.lineTotal, notes: i.notes, options: i.options })),
        subtotal: order.subtotal,
        discountTotal: order.discountTotal,
        serviceCharge: order.serviceCharge,
        tax: order.tax,
        total: order.total,
      },
      width
    );
  }
  return buildTicketForTarget(
    {
      branchName: order.branchName,
      orderNo: order.orderNo,
      channelText: CHANNELS[order.channel] || order.channel,
      tableName: order.tableName,
      customerName: order.customerName,
      createdAtText: formatDate(order.createdAt, true),
      items: order.items.map((i) => ({ name: i.name, qty: i.qty, notes: i.notes, options: i.options, station: i.station })),
      notes: order.notes,
    },
    target,
    width
  );
}

export default function PosClient({
  branch,
  user,
  catalog,
  tables,
  promos,
  customers,
  vouchers,
  shift,
  closedShifts,
  openOrders,
  gateway,
  recentPaidOrders,
  staff,
}: {
  branch: { id: string; name: string; code: string; taxRate: number; serviceRate: number };
  user: { id: string; name: string; role: string };
  staff: { id: string; name: string; role: string }[];
  catalog: CatalogCategory[];
  tables: TableData[];
  promos: PromoData[];
  customers: CustomerData[];
  vouchers: VoucherData[];
  shift: ShiftData | null;
  closedShifts: ClosedShift[];
  openOrders: OpenOrder[];
  gateway: GatewayInfo;
  recentPaidOrders: { id: string; orderNo: string; total: number; paidAt: string | null }[];
}) {
  const router = useRouter();
  const [cart, setCart] = useState<CartLine[]>([]);
  const [channel, setChannel] = useState("DINE_IN");
  const [tableId, setTableId] = useState<string | null>(null);
  const [promoId, setPromoId] = useState("");
  const [voucherCode, setVoucherCode] = useState("");
  const [manualDiscount, setManualDiscount] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("ALL");
  const [modal, setModal] = useState<Modal>({ type: "none" });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedOrder[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(32);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setPaperWidth(savedPaperWidth());
  }, []);

  const orderType = channel === "DINE_IN" ? "DINE_IN" : channel === "TAKEAWAY" ? "TAKEAWAY" : "DELIVERY";
  const table = tables.find((t) => t.id === tableId) || null;
  const selectedCustomer = customers.find((c) => c.id === customerId) || null;
  const selectedVoucher = vouchers.find((v) => v.code === voucherCode) || null;

  const notify = useCallback((kind: "ok" | "err", msg: string) => {
    setToast({ kind, msg });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  // ── Offline: pantau koneksi & antrean lokal ──
  useEffect(() => {
    setOnline(navigator.onLine);
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      if (raw) setQueue(JSON.parse(raw));
    } catch {
      /* abaikan cache rusak */
    }
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch {
      /* penyimpanan penuh: abaikan */
    }
  }, [queue]);

  // ── Layar pelanggan (BroadcastChannel) ──
  const subtotal = useMemo(() => cart.reduce((s, l) => s + l.price * l.qty, 0), [cart]);

  const totals = useMemo(() => {
    const promo = promos.find((p) => p.id === promoId);
    const base = subtotal;
    let promoDiscount = 0;
    if (promo && base >= promo.minPurchase) {
      if (promo.type === "PERCENT") promoDiscount = (base * promo.value) / 100;
      else if (promo.type === "AMOUNT") promoDiscount = Math.min(base, promo.value);
    }
    let voucherDiscount = 0;
    if (selectedVoucher && (!selectedVoucher.customerId || selectedVoucher.customerId === customerId)) {
      const base2 = Math.max(0, base - promoDiscount);
      voucherDiscount = selectedVoucher.discountType === "PERCENT" ? (base2 * selectedVoucher.value) / 100 : selectedVoucher.value;
    }
    const manual = Math.max(0, Number(manualDiscount) || 0);
    const discountTotal = Math.round(Math.min(subtotal, promoDiscount + voucherDiscount + manual));
    const net = subtotal - discountTotal;
    const serviceCharge = orderType === "DINE_IN" ? Math.round((net * branch.serviceRate) / 100) : 0;
    const tax = Math.round((net + serviceCharge) * (branch.taxRate / 100));
    const total = Math.round(net + serviceCharge + tax);
    return { subtotal, promoDiscount: Math.round(promoDiscount), voucherDiscount: Math.round(voucherDiscount), discountTotal, serviceCharge, tax, total };
  }, [subtotal, promoId, voucherCode, manualDiscount, customerId, orderType, branch, promos, selectedVoucher]);

  useEffect(() => {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    const ch = new BroadcastChannel("imbs_pos_display");
    ch.postMessage({
      type: "cart",
      branchName: branch.name,
      tableName: orderType === "DINE_IN" ? table?.name || null : channel,
      items: cart.map((l) => ({ name: l.optionNames.length ? `${l.name} (${l.optionNames.join(", ")})` : l.name, qty: l.qty, price: l.price })),
      subtotal: totals.subtotal,
      discountTotal: totals.discountTotal,
      serviceCharge: totals.serviceCharge,
      tax: totals.tax,
      total: totals.total,
      paid: false,
    });
    return () => ch.close();
  }, [cart, totals, table, orderType, channel, branch.name]);

  // ── Keranjang ──
  function addLine(item: CatalogItem, optionIds: string[] = [], optionNames: string[] = []) {
    const key = `${item.id}|${[...optionIds].sort().join(",")}`;
    const inCart = cart.find((l) => l.key === key);
    if (item.dailyStockLimit != null && item.soldToday + (inCart?.qty || 0) + 1 > item.dailyStockLimit) {
      notify("err", `Batas stok harian ${item.name} tercapai (${item.dailyStockLimit} porsi)`);
      return;
    }
    setCart((prev) =>
      prev.find((l) => l.key === key)
        ? prev.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l))
        : [...prev, { key, menuItemId: item.id, name: item.name, price: item.price, qty: 1, optionIds, optionNames }]
    );
  }

  function changeQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.key === key ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0)
    );
  }

  function clearCart() {
    setCart([]);
    setPromoId("");
    setVoucherCode("");
    setManualDiscount("");
    setCustomerId("");
    setSearch("");
  }

  function onMenuClick(item: CatalogItem) {
    if (item.isPackage && item.packageGroups.length > 0) {
      setModal({ type: "package", item });
    } else {
      addLine(item);
    }
  }

  // ── Kirim pesanan ──
  const flushQueue = useCallback(async () => {
    if (syncing) return;
    const pending = queue;
    if (pending.length === 0) return;
    setSyncing(true);
    let remaining = [...pending];
    for (const q of pending) {
      try {
        const res = await fetch("/api/pos/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(q.payload),
        });
        const data = await res.json().catch(() => ({}));
        remaining = remaining.filter((r) => r.id !== q.id);
        setQueue(remaining);
        if (!res.ok && res.status >= 500) {
          remaining = [...remaining, q];
          setQueue(remaining);
          break;
        }
        if (!res.ok) notify("err", `Transaksi offline gagal: ${data.error || "ditolak server"}`);
        else notify("ok", `Transaksi offline ${q.label} tersinkron`);
      } catch {
        break; // masih offline
      }
    }
    setSyncing(false);
    setQueue(remaining);
    router.refresh();
  }, [queue, syncing, notify, router]);

  useEffect(() => {
    if (online && queue.length > 0 && !syncing) {
      const t = setTimeout(() => flushQueue(), 600);
      return () => clearTimeout(t);
    }
  }, [online, queue.length, syncing, flushQueue]);

  function buildPayload(payments: PaymentRow[]): Record<string, unknown> {
    return {
      branchId: branch.id,
      tableId: orderType === "DINE_IN" ? tableId : null,
      channel,
      orderType,
      customerId: customerId || null,
      customerName: selectedCustomer?.name || null,
      items: cart.map((l) => ({ menuItemId: l.menuItemId, qty: l.qty, packageOptionIds: l.optionIds })),
      promotionId: promoId || null,
      voucherCode: voucherCode || null,
      manualDiscount: Math.max(0, Number(manualDiscount) || 0),
      payments,
      idempotencyKey: newKey(),
    };
  }

  async function submitPaid(payments: PaymentRow[]): Promise<{ ok: boolean; error?: string }> {
    if (!shift) return { ok: false, error: "Buka shift dulu sebelum mencatat transaksi" };
    if (channel === "DINE_IN" && !tableId) return { ok: false, error: "Pilih meja untuk pesanan dine-in" };
    if (selectedVoucher?.customerId && selectedVoucher.customerId !== customerId) return { ok: false, error: "Voucher ini milik pelanggan lain" };
    const payload = buildPayload(payments);

    if (!online) {
      setQueue((q) => [...q, { id: String(payload.idempotencyKey), label: `#${q.length + 1}`, payload }]);
      clearCart();
      setTableId(null);
      setModal({ type: "none" });
      notify("ok", "Offline: transaksi disimpan di perangkat dan akan sinkron otomatis");
      return { ok: true };
    }

    try {
      const res = await fetch("/api/pos/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) return { ok: false, error: data.error || "Gagal menyimpan transaksi" };
      clearCart();
      setTableId(null);
      setModal({ type: "receipt", order: data.order as ReceiptOrder, branchName: branch.name });
      if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel("imbs_pos_display");
        ch.postMessage({ type: "paid", total: data.order.total, change: data.order.change, orderNo: data.order.orderNo });
        ch.close();
      }
      router.refresh();
      return { ok: true };
    } catch {
      setQueue((q) => [...q, { id: String(payload.idempotencyKey), label: `#${q.length + 1}`, payload }]);
      setOnline(false);
      clearCart();
      setTableId(null);
      setModal({ type: "none" });
      notify("ok", "Koneksi terputus: transaksi disimpan di perangkat");
      return { ok: true };
    }
  }

  async function submitUnpaid(): Promise<{ ok: boolean; error?: string }> {
    if (!shift) return { ok: false, error: "Buka shift dulu sebelum mencatat pesanan" };
    if (orderType === "DINE_IN" && !tableId) return { ok: false, error: "Pilih meja untuk menyimpan tagihan terbuka" };
    const payload = buildPayload([]);
    try {
      const res = await fetch("/api/pos/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) return { ok: false, error: data.error || "Gagal menyimpan pesanan" };
      clearCart();
      setModal({ type: "none" });
      notify("ok", `Tagihan ${data.order.orderNo} disimpan. Total ${formatIDR(data.order.total)}`);
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, error: "Tidak dapat terhubung ke server" };
    }
  }

  async function payOpenOrder(orderId: string, payments: PaymentRow[]): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/orders/${orderId}/pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payments }) });
      const data = await res.json();
      if (!res.ok) return { ok: false, error: data.error || "Gagal melunasi pesanan" };
      setModal({ type: "receipt", order: data.order as ReceiptOrder, branchName: branch.name });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, error: "Tidak dapat terhubung ke server" };
    }
  }

  // ── Pembayaran lewat payment gateway (QRIS / VA) ──
  async function submitGatewayCart(method: string, bank?: string): Promise<{ ok: boolean; error?: string }> {
    if (!shift) return { ok: false, error: "Buka shift dulu sebelum mencatat transaksi" };
    if (channel === "DINE_IN" && !tableId) return { ok: false, error: "Pilih meja untuk pesanan dine-in" };
    if (selectedVoucher?.customerId && selectedVoucher.customerId !== customerId) return { ok: false, error: "Voucher ini milik pelanggan lain" };
    if (!online) return { ok: false, error: "Pembayaran lewat gateway butuh koneksi online" };
    try {
      const res = await fetch("/api/pos/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(buildPayload([])) });
      const data = await res.json();
      if (!res.ok) return { ok: false, error: data.error || "Gagal menyimpan pesanan" };
      const order = data.order;
      const ch = await fetch("/api/payments/gateway/charge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: order.id, method, bank }) });
      const cd = await ch.json().catch(() => ({}));
      if (!ch.ok) {
        clearCart();
        setTableId(null);
        setModal({ type: "none" });
        router.refresh();
        return { ok: false, error: `${cd.error || "Gagal membuat pembayaran"} · Tagihan ${order.orderNo} tersimpan di daftar tagihan terbuka` };
      }
      clearCart();
      setTableId(null);
      setModal({ type: "gateway", payment: cd.payment as GatewayPayment });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, error: "Tidak dapat terhubung ke server" };
    }
  }

  async function payOpenOrderGateway(orderId: string, method: string, bank?: string): Promise<{ ok: boolean; error?: string }> {
    if (!online) return { ok: false, error: "Pembayaran lewat gateway butuh koneksi online" };
    try {
      const res = await fetch("/api/payments/gateway/charge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId, method, bank }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data.error || "Gagal membuat pembayaran gateway" };
      setModal({ type: "gateway", payment: data.payment as GatewayPayment });
      return { ok: true };
    } catch {
      return { ok: false, error: "Tidak dapat terhubung ke server" };
    }
  }

  async function confirmPayment(payments: PaymentRow[], meta: { bank?: string }): Promise<{ ok: boolean; error?: string }> {
    if (modal.type !== "pay") return { ok: false, error: "Pembayaran tidak dikenal" };
    const gwRows = payments.filter((p) => isGatewayMethod(gateway.enabled, p.method));
    if (gwRows.length > 0) {
      const targetTotal = modal.target.kind === "cart" ? totals.total : modal.target.order.total;
      if (payments.length !== 1 || payments[0].amount + 0.5 < targetTotal) {
        return { ok: false, error: "QRIS/VA lewat gateway harus melunasi seluruh tagihan tanpa split bayar" };
      }
      const method = payments[0].method;
      return modal.target.kind === "cart" ? submitGatewayCart(method, meta.bank) : payOpenOrderGateway(modal.target.order.id, method, meta.bank);
    }
    return modal.target.kind === "cart" ? submitPaid(payments) : payOpenOrder(modal.target.order.id, payments);
  }

  // ── Filter menu ──
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog
      .filter((c) => categoryId === "ALL" || c.id === categoryId)
      .map((c) => ({ ...c, items: c.items.filter((i) => !q || i.name.toLowerCase().includes(q) || (i.description || "").toLowerCase().includes(q)) }))
      .filter((c) => c.items.length > 0);
  }, [catalog, categoryId, search]);

  async function printOpenOrder(order: OpenOrder, target: PrintTarget) {
    try {
      const bytes = buildOrderBytes(
        {
          branchName: branch.name,
          orderNo: order.orderNo,
          createdAt: order.createdAt,
          channel: order.channel,
          tableName: order.tableName,
          customerName: order.customerName,
          notes: order.notes,
          subtotal: order.subtotal,
          discountTotal: order.discountTotal,
          serviceCharge: order.serviceCharge,
          tax: order.tax,
          total: order.total,
          items: order.items.map((i) => ({ name: i.name, qty: i.qty, lineTotal: i.lineTotal, notes: i.notes, station: i.station, options: i.options })),
        },
        target,
        paperWidth
      );
      if (!bytes) {
        notify("err", `Tidak ada item ${targetItemLabel(target)} pada tagihan ini`);
        return;
      }
      if (!hasUsbPrinter()) await pairUsbPrinter();
      await sendEscPos(bytes);
      const label = target === "BILL" ? "Bill" : PRINT_TARGETS.find((t) => t.value === target)?.label || "Tiket";
      notify("ok", `${label} ${order.orderNo} terkirim ke printer`);
    } catch (e) {
      notify("err", printerErrorMessage(e));
    }
  }

  const openOrderForTable = (id: string) => openOrders.find((o) => o.tableId === id);

  return (
    <div className="space-y-4">
      {/* Header */}
      <header className="rise flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="display text-[clamp(1.9rem,3vw,2.6rem)] font-semibold">Kasir</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink/55">
            <span>{branch.name}</span>
            <span aria-hidden>·</span>
            {shift ? (
              <span>
                Shift dibuka {formatTime(shift.openedAt)} · kas awal {formatIDR(shift.openingCash)}
              </span>
            ) : (
              <span className="font-medium text-coral">Belum ada shift terbuka</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold ${online ? "bg-[#e2f2eb] text-mint" : "bg-[#fbeceb] text-coral"}`}>
            {online ? <WifiHigh size={14} weight="light" /> : <WifiSlash size={14} weight="light" />}
            {online ? "Online" : `Offline${queue.length ? ` · ${queue.length} antre` : ""}`}
          </span>
          {queue.length > 0 && online && (
            <button onClick={() => flushQueue()} disabled={syncing} className="btn btn-ghost btn-sm">
              <ArrowClockwise size={14} weight="light" className={syncing ? "animate-spin" : ""} /> Sinkronkan {queue.length}
            </button>
          )}
          <button onClick={() => setModal({ type: "shifts" })} className="btn btn-ghost btn-sm">
            <ClockCounterClockwise size={15} weight="light" /> Riwayat shift
          </button>
          <select
            aria-label="Lebar kertas printer"
            className="select !w-auto !py-1.5 !text-[11px]"
            value={paperWidth}
            onChange={(e) => {
              const w: PaperWidth = e.target.value === "48" ? 48 : 32;
              setPaperWidth(w);
              rememberPaperWidth(w);
            }}
          >
            {PAPER_WIDTHS.map((w) => (
              <option key={w.value} value={w.value}>{w.label}</option>
            ))}
          </select>
          <button
            onClick={async () => {
              try {
                const name = await pairUsbPrinter();
                notify("ok", `Printer ${name} siap dipakai`);
              } catch (e) {
                notify("err", printerErrorMessage(e));
              }
            }}
            className="btn btn-ghost btn-sm"
          >
            <Printer size={15} weight="light" /> Hubungkan printer
          </button>
          <button onClick={() => setModal({ type: "refund" })} className="btn btn-ghost btn-sm">
            <Receipt size={15} weight="light" /> Refund
          </button>
          {shift ? (
            <>
              <button onClick={() => setModal({ type: "x-report" })} className="btn btn-ghost btn-sm">
                <Receipt size={15} weight="light" /> Laporan X
              </button>
              <button onClick={() => setModal({ type: "shift-close" })} className="btn btn-soft btn-sm">
                <StopCircle size={15} weight="light" /> Tutup shift
              </button>
            </>
          ) : (
            <button onClick={() => setModal({ type: "shift-open" })} className="btn btn-sun btn-sm">
              <PlayCircle size={15} weight="light" /> Buka shift
            </button>
          )}
        </div>
      </header>

      {!online && (
        <div role="status" className="rise flex items-center gap-2 rounded-2xl bg-[#fbeceb] px-4 py-3 text-xs font-medium text-coral">
          <WifiSlash size={16} weight="light" /> Koneksi terputus. Menu tetap bisa dipesan dan transaksi disimpan di perangkat, lalu sinkron otomatis saat online.
        </div>
      )}
      {openOrders.length > 0 && (
        <div className="rise flex items-center gap-2 rounded-2xl bg-sun/35 px-4 py-3 text-xs font-medium text-ink/75">
          <Receipt size={16} weight="light" /> Ada {openOrders.length} tagihan terbuka (QR, kiosk, atau bill meja) yang menunggu pembayaran.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Kiri: kanal, meja, menu */}
        <div className="min-w-0 space-y-4">
          {/* Kanal & meja */}
          <section className="rise rise-1 bezel">
            <div className="bezel-core space-y-4 p-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  ["DINE_IN", "Dine-in"],
                  ["TAKEAWAY", "Takeaway"],
                  ["GOFOOD", "GoFood"],
                  ["GRABFOOD", "GrabFood"],
                  ["SHOPEEFOOD", "ShopeeFood"],
                ].map(([code, label]) => (
                  <button
                    key={code}
                    onClick={() => {
                      setChannel(code);
                      if (code !== "DINE_IN") setTableId(null);
                    }}
                    className={`rounded-full px-4 py-2 text-xs font-semibold transition-all duration-500 ${
                      channel === code ? "bg-violet text-white shadow-[0_10px_24px_-16px_rgba(52,44,118,0.9)]" : "bg-violet-soft text-violet/70 hover:text-violet"
                    }`}
                    style={{ transitionTimingFunction: "cubic-bezier(0.32,0.72,0,1)" }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {channel === "DINE_IN" && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-ink/55">
                      Meja {table ? <span className="text-violet">· {table.name} ({table.capacity} kursi)</span> : "· pilih meja"}
                      {table?.groupCode ? <span className="text-olive"> · grup {table.groupCode}</span> : null}
                    </p>
                    <button onClick={() => setModal({ type: "link" })} className="inline-flex min-h-8 items-center gap-1 text-[11px] font-semibold text-violet hover:underline">
                      <LinkSimple size={13} weight="light" /> Gabung meja
                    </button>
                  </div>
                  <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                    {tables.map((t) => {
                      const active = tableId === t.id;
                      const hasBill = openOrderForTable(t.id);
                      return (
                        <button
                          key={t.id}
                          onClick={() => setTableId(active ? null : t.id)}
                          className={`min-w-[104px] shrink-0 rounded-2xl border px-3 py-2.5 text-left transition-all duration-500 ${
                            active
                              ? "border-violet bg-violet text-white"
                              : t.status === "OCCUPIED"
                                ? "border-sun/70 bg-sun/20 text-ink hover:border-violet/40"
                                : t.status === "RESERVED"
                                  ? "border-lavender bg-lavender/25 text-ink hover:border-violet/40"
                                  : "border-violet/10 bg-white text-ink hover:border-violet/40"
                          }`}
                          style={{ transitionTimingFunction: "cubic-bezier(0.32,0.72,0,1)" }}
                        >
                          <span className="block text-xs font-semibold">{t.name}</span>
                          <span className={`block text-[10px] ${active ? "text-lavender" : "text-ink/45"}`}>
                            {t.area} · {t.capacity} org
                          </span>
                          <span className={`mt-1 block text-[10px] font-semibold ${active ? "text-sun" : t.status === "OCCUPIED" ? "text-olive" : t.status === "RESERVED" ? "text-violet" : "text-mint"}`}>
                            {t.status === "OCCUPIED" ? (hasBill ? "Ada tagihan" : "Terisi") : t.status === "RESERVED" ? "Reservasi" : "Kosong"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <label className="relative flex-1">
                  <span className="sr-only">Cari menu</span>
                  <MagnifyingGlass size={16} weight="light" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/40" />
                  <input className="input !pl-9" placeholder="Cari menu…" value={search} onChange={(e) => setSearch(e.target.value)} />
                </label>
                <div className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto">
                  <button onClick={() => setCategoryId("ALL")} className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold transition-all duration-500 ${categoryId === "ALL" ? "bg-violet text-white" : "bg-violet-soft text-violet/70"}`}>
                    Semua
                  </button>
                  {catalog.map((c) => (
                    <button key={c.id} onClick={() => setCategoryId(c.id)} className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold transition-all duration-500 ${categoryId === c.id ? "bg-violet text-white" : "bg-violet-soft text-violet/70"}`}>
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Grid menu */}
          <div className="rise rise-2 space-y-5">
            {filtered.length === 0 && <p className="rounded-2xl border border-dashed border-violet/15 px-4 py-10 text-center text-sm text-ink/45">Menu tidak ditemukan.</p>}
            {filtered.map((c) => (
              <section key={c.id}>
                <h2 className="mb-2.5 px-1 text-sm font-semibold text-ink/70">{c.name}</h2>
                <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-3 2xl:grid-cols-4">
                  {c.items.map((item) => {
                    const Icon = MENU_ICONS[item.icon] || BowlFood;
                    const remaining = item.dailyStockLimit != null ? Math.max(0, item.dailyStockLimit - item.soldToday) : null;
                    const soldOut = remaining !== null && remaining <= 0;
                    const inCartQty = cart.filter((l) => l.menuItemId === item.id).reduce((s, l) => s + l.qty, 0);
                    return (
                      <button
                        key={item.id}
                        onClick={() => onMenuClick(item)}
                        disabled={soldOut}
                        className="group relative flex flex-col rounded-[22px] border border-violet/8 bg-white p-3.5 text-left transition-all duration-500 hover:-translate-y-0.5 hover:border-violet/25 hover:shadow-[0_20px_40px_-28px_rgba(28,23,69,0.55)] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
                        style={{ transitionTimingFunction: "cubic-bezier(0.32,0.72,0,1)" }}
                      >
                        <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl" style={{ background: `${item.color}22`, color: item.color === "#E5D915" ? "#7F764D" : item.color }}>
                          <Icon size={21} weight="light" />
                        </span>
                        <span className="text-[13px] font-semibold leading-snug text-ink">{item.name}</span>
                        <span className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink/45">{item.description}</span>
                        <span className="mt-3 flex items-center justify-between gap-2">
                          <span className="num text-[13px] font-semibold text-violet">{formatIDR(item.price)}</span>
                          {remaining !== null && (
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${soldOut ? "bg-[#fbeceb] text-coral" : remaining <= 3 ? "bg-sun/40 text-ink" : "bg-violet-soft text-violet/70"}`}>
                              {soldOut ? "Habis" : `Sisa ${remaining}`}
                            </span>
                          )}
                        </span>
                        {inCartQty > 0 && (
                          <span className="absolute -right-1.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-sun px-1.5 text-[11px] font-bold text-ink shadow">{inCartQty}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          {/* Tagihan terbuka */}
          {openOrders.length > 0 && (
            <section className="rise rise-3">
              <h2 className="mb-2.5 px-1 text-sm font-semibold text-ink/70">Tagihan terbuka</h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {openOrders.map((o) => (
                  <OpenOrderCard
                    key={o.id}
                    order={o}
                    tables={tables}
                    onPay={() => setModal({ type: "pay", target: { kind: "order", order: o } })}
                    onSplit={() => setModal({ type: "split", order: o })}
                    onVoid={() => setModal({ type: "void", order: o })}
                    onPrint={(target) => void printOpenOrder(o, target)}
                    onMove={async (newTableId) => {
                      const res = await fetch(`/api/orders/${o.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tableId: newTableId }) });
                      const data = await res.json();
                      if (!res.ok) notify("err", data.error || "Gagal pindah meja");
                      else {
                        notify("ok", `Pesanan ${o.orderNo} dipindah ke ${tables.find((t) => t.id === newTableId)?.name || "-"}`);
                        router.refresh();
                      }
                    }}
                  />
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Kanan: keranjang */}
        <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <section className="rise rise-2 bezel">
            <div className="bezel-core flex max-h-[calc(100dvh-2rem)] flex-col p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold">Pesanan</h2>
                  <p className="text-[11px] text-ink/45">
                    {channel === "DINE_IN" ? table?.name || "Belum pilih meja" : channel} · {cart.reduce((s, l) => s + l.qty, 0)} item
                  </p>
                </div>
                {cart.length > 0 && (
                  <button onClick={clearCart} className="inline-flex items-center gap-1 text-[11px] font-semibold text-coral hover:underline">
                    <Trash size={13} weight="light" /> Kosongkan
                  </button>
                )}
              </div>

              <div className="thin-scroll -mx-1 max-h-[34dvh] min-h-[110px] flex-1 space-y-2 overflow-y-auto px-1">
                {cart.length === 0 && (
                  <div className="flex h-full min-h-[110px] flex-col items-center justify-center rounded-2xl border border-dashed border-violet/15 px-4 text-center">
                    <p className="text-xs font-medium text-ink/50">Pilih menu untuk mulai pesanan.</p>
                  </div>
                )}
                {cart.map((l) => (
                  <div key={l.key} className="flex items-start gap-2 rounded-2xl bg-violet-soft/60 p-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold leading-snug">{l.name}</p>
                      {l.optionNames.length > 0 && <p className="text-[10px] text-ink/50">{l.optionNames.join(", ")}</p>}
                      <p className="num mt-0.5 text-[11px] text-violet/80">{formatIDR(l.price)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button aria-label={`Kurangi ${l.name}`} onClick={() => changeQty(l.key, -1)} className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-violet ring-1 ring-violet/10 transition-colors hover:bg-violet hover:text-white">
                        <Minus size={12} weight="bold" />
                      </button>
                      <span className="num w-6 text-center text-xs font-semibold">{l.qty}</span>
                      <button aria-label={`Tambah ${l.name}`} onClick={() => changeQty(l.key, 1)} className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-violet ring-1 ring-violet/10 transition-colors hover:bg-violet hover:text-white">
                        <Plus size={12} weight="bold" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-3 space-y-2 border-t border-violet/8 pt-3">
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <span className="field-label">Pelanggan (Loop)</span>
                    <select className="select !py-1.5 !text-xs" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                      <option value="">Tamu umum</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.points} poin
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">Promo</span>
                    <select className="select !py-1.5 !text-xs" value={promoId} onChange={(e) => setPromoId(e.target.value)}>
                      <option value="">Tanpa promo</option>
                      {promos
                        .filter((p) => !p.channel || p.channel === channel)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">Voucher</span>
                    <select className="select !py-1.5 !text-xs" value={voucherCode} onChange={(e) => setVoucherCode(e.target.value)}>
                      <option value="">Tanpa voucher</option>
                      {vouchers.map((v) => (
                        <option key={v.code} value={v.code}>
                          {v.code} — {v.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">Diskon manual (Rp)</span>
                    <input type="number" min={0} className="input !py-1.5 !text-xs" placeholder="0" value={manualDiscount} onChange={(e) => setManualDiscount(e.target.value)} />
                  </label>
                </div>

                <div className="space-y-1 rounded-2xl bg-violet-soft/50 p-3 text-xs">
                  <div className="flex justify-between text-ink/60">
                    <span>Subtotal</span>
                    <span className="num">{formatIDR(totals.subtotal)}</span>
                  </div>
                  {totals.discountTotal > 0 && (
                    <div className="flex justify-between text-olive">
                      <span>Diskon</span>
                      <span className="num">−{formatIDR(totals.discountTotal)}</span>
                    </div>
                  )}
                  {orderType === "DINE_IN" && (
                    <div className="flex justify-between text-ink/60">
                      <span>Service {branch.serviceRate}%</span>
                      <span className="num">{formatIDR(totals.serviceCharge)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-ink/60">
                    <span>PPN {branch.taxRate}%</span>
                    <span className="num">{formatIDR(totals.tax)}</span>
                  </div>
                  <div className="flex items-baseline justify-between border-t border-violet/10 pt-1.5 text-ink">
                    <span className="font-semibold">Total</span>
                    <span className="num display text-xl font-semibold text-violet">{formatIDR(totals.total)}</span>
                  </div>
                </div>

                {selectedVoucher && (selectedVoucher.customerId === null || selectedVoucher.customerId === customerId) && (
                  <p className="text-[11px] text-mint">Voucher {selectedVoucher.code} akan dipakai setelah pembayaran.</p>
                )}
                {customerId && (
                  <p className="flex items-center gap-1 text-[11px] text-ink/50">
                    <UsersThree size={13} weight="light" /> {selectedCustomer?.name} akan dapat {Math.floor(totals.total / 10000)} poin dari transaksi ini.
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    onClick={async () => {
                      setBusy(true);
                      const res = await submitUnpaid();
                      setBusy(false);
                      if (!res.ok) notify("err", res.error || "Gagal menyimpan");
                    }}
                    disabled={busy || cart.length === 0}
                    className="btn btn-soft"
                  >
                    Simpan tagihan
                  </button>
                  <button
                    onClick={() => {
                      if (!shift) return notify("err", "Buka shift dulu");
                      if (channel === "DINE_IN" && !tableId) return notify("err", "Pilih meja dulu");
                      if (cart.length === 0) return notify("err", "Keranjang masih kosong");
                      if (!online) return notify("err", "Offline: pembayaran tunai/non-tunai akan masuk antrean. Tekan Bayar untuk lanjut.");
                      setModal({ type: "pay", target: { kind: "cart" } });
                    }}
                    disabled={busy || cart.length === 0}
                    className="btn btn-sun btn-lg group"
                  >
                    Bayar
                    <span className="icon-pill bg-violet/10">
                      <Receipt size={15} weight="bold" />
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        </aside>
      </div>

      {/* Modals */}
      {modal.type === "package" && (
        <PackageModal
          item={modal.item}
          onClose={() => setModal({ type: "none" })}
          onAdd={(ids, names) => {
            addLine(modal.item, ids, names);
            setModal({ type: "none" });
          }}
        />
      )}
      {modal.type === "pay" && (
        <PaymentModal
          title={modal.target.kind === "cart" ? "Pembayaran" : `Pelunasi ${modal.target.order.orderNo}`}
          total={modal.target.kind === "cart" ? totals.total : modal.target.order.total}
          gateway={gateway}
          onClose={() => setModal({ type: "none" })}
          onConfirm={confirmPayment}
        />
      )}
      {modal.type === "gateway" && (
        <GatewayModal
          payment={modal.payment}
          onClose={() => {
            setModal({ type: "none" });
            router.refresh();
          }}
          onPaid={(order) => {
            setModal({ type: "receipt", order, branchName: branch.name });
            if (typeof BroadcastChannel !== "undefined") {
              const ch = new BroadcastChannel("imbs_pos_display");
              ch.postMessage({ type: "paid", total: order.total, change: order.change, orderNo: order.orderNo });
              ch.close();
            }
            router.refresh();
          }}
        />
      )}
      {modal.type === "receipt" && <ReceiptModal order={modal.order} branchName={modal.branchName} paperWidth={paperWidth} onClose={() => setModal({ type: "none" })} />}
      {modal.type === "shift-open" && (
        <ShiftOpenModal
          onClose={() => setModal({ type: "none" })}
          onDone={() => {
            setModal({ type: "none" });
            router.refresh();
          }}
          notify={notify}
          branchId={branch.id}
        />
      )}
      {modal.type === "shift-close" && shift && (
        <ShiftCloseModal
          shift={shift}
          branchId={branch.id}
          paperWidth={paperWidth}
          onClose={() => setModal({ type: "none" })}
          onDone={() => {
            setModal({ type: "none" });
            router.refresh();
          }}
          notify={notify}
        />
      )}
      {modal.type === "x-report" && shift && (
        <XReportModal
          shift={shift}
          branchId={branch.id}
          staff={staff}
          currentUserId={user.id}
          paperWidth={paperWidth}
          notify={notify}
          onClose={() => setModal({ type: "none" })}
          onShiftChanged={() => {
            setModal({ type: "none" });
            router.refresh();
          }}
        />
      )}
      {modal.type === "shifts" && <ShiftHistoryModal shifts={closedShifts} branchName={branch.name} branchId={branch.id} paperWidth={paperWidth} onClose={() => setModal({ type: "none" })} />}
      {modal.type === "refund" && (
        <RefundModal
          orders={recentPaidOrders}
          onClose={() => setModal({ type: "none" })}
          onDone={(msg) => {
            setModal({ type: "none" });
            notify("ok", msg);
            router.refresh();
          }}
          onError={(msg) => notify("err", msg)}
        />
      )}
      {modal.type === "void" && (
        <VoidOrderModal
          order={modal.order}
          onClose={() => setModal({ type: "none" })}
          onDone={(msg) => {
            setModal({ type: "none" });
            notify("ok", msg);
            router.refresh();
          }}
          onError={(msg) => notify("err", msg)}
        />
      )}
      {modal.type === "split" && (
        <SplitModal
          order={modal.order}
          onClose={() => setModal({ type: "none" })}
          onDone={(msg) => {
            setModal({ type: "none" });
            notify("ok", msg);
            router.refresh();
          }}
          onError={(msg) => notify("err", msg)}
        />
      )}
      {modal.type === "link" && (
        <LinkTableModal
          tables={tables}
          onClose={() => setModal({ type: "none" })}
          onDone={(code) => {
            setModal({ type: "none" });
            notify("ok", `Meja digabung dengan kode grup ${code}`);
            router.refresh();
          }}
          onError={(msg) => notify("err", msg)}
        />
      )}

      {toast && (
        <div role="status" className={`sheet-in fixed bottom-5 left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-[0_20px_50px_-20px_rgba(28,23,69,0.6)] ${toast.kind === "ok" ? "bg-violet text-white" : "bg-[#fbeceb] text-coral"}`}>
          {toast.kind === "ok" ? <CheckCircle size={16} weight="light" /> : <WarningCircle size={16} weight="light" />}
          <span>{toast.msg}</span>
          <button aria-label="Tutup notifikasi" onClick={() => setToast(null)} className="ml-1 opacity-70 hover:opacity-100">
            <X size={13} weight="bold" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Sub-komponen ───────────────────────── */

function Overlay({ children, onClose, wide = false }: { children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[65] flex items-end justify-center p-3 sm:items-center">
      <div className="absolute inset-0 bg-ink/45 backdrop-blur-md" onClick={onClose} />
      <div className={`sheet-in relative max-h-[92dvh] w-full overflow-y-auto rounded-[28px] bg-white p-5 shadow-[0_40px_80px_-30px_rgba(28,23,69,0.6)] ${wide ? "max-w-2xl" : "sm:max-w-md"}`}>{children}</div>
    </div>
  );
}

function OpenOrderCard({
  order,
  tables,
  onPay,
  onSplit,
  onVoid,
  onPrint,
  onMove,
}: {
  order: OpenOrder;
  tables: TableData[];
  onPay: () => void;
  onSplit: () => void;
  onVoid: () => void;
  onPrint: (target: PrintTarget) => void;
  onMove: (tableId: string) => void;
}) {
  const [target, setTarget] = useState("");
  return (
    <div className="rounded-[22px] border border-violet/8 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold">{order.orderNo}</p>
          <p className="mt-0.5 text-[11px] text-ink/50">
            {order.tableName || order.channel} · {order.customerName || "Tamu"} · {formatTime(order.createdAt)}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge tone="sun">{order.status === "PENDING" ? "Antre" : order.status === "PREPARING" ? "Dimasak" : "Siap"}</Badge>
          <Badge tone={badgeTone(order.channel)}>{order.channel}</Badge>
        </div>
      </div>
      <ul className="mt-3 space-y-1 text-[11px] text-ink/60">
        {order.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-2">
            <span>
              {i.qty}× {i.name}
              {i.notes ? ` · ${i.notes}` : ""}
            </span>
            <span className="num">{formatIDR(i.unitPrice * i.qty)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-violet/8 pt-3">
        {PRINT_TARGETS.map((t) => (
          <button key={t.value} onClick={() => onPrint(t.value)} className="btn btn-ghost btn-sm justify-center">
            <Printer size={12} weight="light" /> {t.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-violet/8 pt-3">
        <span className="num text-sm font-semibold text-violet">{formatIDR(order.total)}</span>
        <div className="flex gap-1.5">
          <button onClick={onVoid} className="btn btn-ghost btn-sm text-coral">
            Void
          </button>
          <button onClick={onSplit} className="btn btn-ghost btn-sm">
            <Scissors size={13} weight="light" /> Pisah
          </button>
          <button onClick={onPay} className="btn btn-sun btn-sm">
            Bayar
          </button>
        </div>
      </div>
      {order.tableId && (
        <div className="mt-3 flex items-center gap-2">
          <label className="sr-only" htmlFor={`move-${order.id}`}>
            Pindah meja
          </label>
          <select id={`move-${order.id}`} className="select !py-1.5 !text-[11px]" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Pindah meja ke…</option>
            {tables.filter((t) => t.id !== order.tableId).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.area})
              </option>
            ))}
          </select>
          <button
            disabled={!target}
            onClick={() => {
              onMove(target);
              setTarget("");
            }}
            className="btn btn-soft btn-sm shrink-0"
          >
            Pindah
          </button>
        </div>
      )}
    </div>
  );
}

function PackageModal({ item, onClose, onAdd }: { item: CatalogItem; onClose: () => void; onAdd: (ids: string[], names: string[]) => void }) {
  const [selected, setSelected] = useState<Record<string, string[]>>(() => {
    const init: Record<string, string[]> = {};
    for (const g of item.packageGroups) init[g.id] = g.options.slice(0, g.minSelect).map((o) => o.menuItemId);
    return init;
  });
  const [error, setError] = useState<string | null>(null);

  function toggle(group: PackageGroupData, optionId: string) {
    setError(null);
    setSelected((prev) => {
      const cur = prev[group.id] || [];
      if (cur.includes(optionId)) {
        if (cur.length <= group.minSelect) return prev;
        return { ...prev, [group.id]: cur.filter((x) => x !== optionId) };
      }
      if (cur.length >= group.maxSelect) {
        if (group.maxSelect === 1) return { ...prev, [group.id]: [optionId] };
        return prev;
      }
      return { ...prev, [group.id]: [...cur, optionId] };
    });
  }

  function submit() {
    for (const g of item.packageGroups) {
      const n = (selected[g.id] || []).length;
      if (n < g.minSelect) {
        setError(`Pilih minimal ${g.minSelect} untuk ${g.name}`);
        return;
      }
    }
    const ids: string[] = [];
    const names: string[] = [];
    for (const g of item.packageGroups) {
      for (const oid of selected[g.id] || []) {
        const opt = g.options.find((o) => o.menuItemId === oid);
        if (opt) {
          ids.push(opt.menuItemId);
          names.push(opt.name);
        }
      }
    }
    onAdd(ids, names);
  }

  return (
    <Overlay onClose={onClose}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="display text-xl font-semibold">{item.name}</h3>
          <p className="mt-1 text-xs text-ink/50">{formatIDR(item.price)} · pilih isi paket</p>
        </div>
        <button aria-label="Tutup" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet">
          <X size={15} weight="bold" />
        </button>
      </div>
      <div className="space-y-4">
        {item.packageGroups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 text-xs font-semibold text-ink/70">
              {g.name} <span className="font-normal text-ink/40">({g.minSelect === g.maxSelect ? g.minSelect : `${g.minSelect}–${g.maxSelect}`})</span>
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {g.options.map((o) => {
                const active = (selected[g.id] || []).includes(o.menuItemId);
                return (
                  <button
                    key={o.menuItemId}
                    type="button"
                    onClick={() => toggle(g, o.menuItemId)}
                    className={`rounded-2xl border px-3 py-2.5 text-left text-xs font-semibold transition-all duration-500 ${active ? "border-violet bg-violet text-white" : "border-violet/12 bg-white text-ink hover:border-violet/40"}`}
                  >
                    {o.name}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        {error && <p className="rounded-xl bg-[#fbeceb] px-3 py-2 text-xs text-coral">{error}</p>}
        <button onClick={submit} className="btn btn-sun btn-lg w-full">
          Tambah ke pesanan
        </button>
      </div>
    </Overlay>
  );
}

function PaymentModal({
  title,
  total,
  gateway,
  onClose,
  onConfirm,
}: {
  title: string;
  total: number;
  gateway: GatewayInfo;
  onClose: () => void;
  onConfirm: (payments: PaymentRow[], meta: { bank?: string }) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [method, setMethod] = useState("CASH");
  const [amount, setAmount] = useState(String(total));
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [bank, setBank] = useState(gateway.banks[0] || "bca");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const gatewayMethod = isGatewayMethod(gateway.enabled, method);
  const paid = rows.reduce((s, r) => s + r.amount, 0);
  const remaining = Math.max(0, total - paid);
  const current = Number(amount) || 0;
  const valid = paid + current >= total - 0.5 && current > 0;

  function pickMethod(code: string) {
    setMethod(code);
    setError(null);
    if (isGatewayMethod(gateway.enabled, code)) {
      setRows([]);
      setAmount(String(total));
    }
  }

  function addRow() {
    if (current <= 0) return;
    setRows((r) => [...r, { method, amount: current }]);
    setAmount(String(Math.max(0, total - paid - current)));
    setError(null);
  }

  async function submit() {
    if (gatewayMethod && rows.length > 0) {
      setError("Pembayaran gateway harus melunasi seluruh tagihan tanpa split bayar");
      return;
    }
    let payments = rows;
    if (current > 0 && paid + current >= total - 0.5) {
      payments = [...rows, { method, amount: current }];
    }
    if (payments.reduce((s, p) => s + p.amount, 0) < total - 0.5) {
      setError("Total pembayaran masih kurang");
      return;
    }
    setBusy(true);
    const res = await onConfirm(payments, { bank: gatewayMethod && method === "VA" ? bank : undefined });
    setBusy(false);
    if (!res.ok) setError(res.error || "Pembayaran gagal");
  }

  return (
    <Overlay onClose={onClose}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="display text-xl font-semibold">{title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <p className="num text-sm font-semibold text-violet">Total {formatIDR(total)}</p>
            <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${gateway.enabled ? "bg-[#e2f2eb] text-mint" : "bg-violet-soft text-violet/70"}`}>
              {gateway.enabled ? `Midtrans ${gateway.mode}` : "Mode simulasi"}
            </span>
          </div>
        </div>
        <button aria-label="Tutup" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet">
          <X size={15} weight="bold" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {PAYMENT_METHODS.map((m) => {
          const Icon = methodIcon(m.code);
          const active = method === m.code;
          return (
            <button
              key={m.code}
              type="button"
              onClick={() => pickMethod(m.code)}
              className={`flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-[11px] font-semibold transition-all duration-500 ${active ? "border-violet bg-violet text-white" : "border-violet/12 bg-white text-ink/70 hover:border-violet/40"}`}
            >
              <Icon size={18} weight="light" />
              {m.label}
            </button>
          );
        })}
      </div>

      {gatewayMethod && (
        <div className="mt-3 space-y-2 rounded-2xl bg-violet-soft/50 p-3 text-[11px] leading-relaxed text-ink/60">
          <p>
            {method === "QRIS"
              ? "Kode QR dibuat di Midtrans. Status lunas masuk otomatis lewat webhook atau tombol cek status."
              : method === "VA"
                ? "Nomor virtual account dibuat di Midtrans. Status lunas masuk otomatis lewat webhook atau tombol cek status."
                : "Pembayaran dompet digital dibuat di Midtrans (QR atau tautan aplikasi). Status lunas masuk otomatis lewat webhook atau tombol cek status."}
          </p>
          {method === "VA" && (
            <label className="block">
              <span className="field-label">Bank</span>
              <select className="select !py-1.5 !text-xs" value={bank} onChange={(e) => setBank(e.target.value)}>
                {gateway.banks.map((b) => (
                  <option key={b} value={b}>
                    {b.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      <div className="mt-4">
        <label className="field-label" htmlFor="pay-amount">
          Jumlah dibayar ({method === "CASH" ? "Tunai" : PAYMENT_METHODS.find((m) => m.code === method)?.label})
        </label>
        <input id="pay-amount" type="number" inputMode="numeric" className="input num !text-lg !font-semibold" value={amount} onChange={(e) => setAmount(e.target.value)} />
        {method === "CASH" && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[remaining || total, 50000, 100000, 150000, 200000].filter((v, i, a) => v > 0 && a.indexOf(v) === i).map((v, i) => (
              <button key={`${v}-${i}`} type="button" onClick={() => setAmount(String(Math.max(remaining, v)))} className="rounded-full bg-violet-soft px-3 py-1.5 text-[11px] font-semibold text-violet transition-colors hover:bg-lavender/50">
                {i === 0 && remaining > 0 && v === remaining ? "Uang pas" : formatIDR(v)}
              </button>
            ))}
          </div>
        )}
        {!gatewayMethod && (
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={addRow} disabled={current <= 0 || remaining <= 0} className="btn btn-ghost btn-sm flex-1">
              Tambah pembayaran (split bayar)
            </button>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <div className="mt-3 space-y-1.5 rounded-2xl bg-violet-soft/60 p-3">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center justify-between text-xs">
              <span className="font-medium">
                {PAYMENT_METHODS.find((m) => m.code === r.method)?.label || r.method}
              </span>
              <span className="flex items-center gap-2">
                <span className="num">{formatIDR(r.amount)}</span>
                <button aria-label="Hapus pembayaran" onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))} className="text-coral">
                  <X size={12} weight="bold" />
                </button>
              </span>
            </div>
          ))}
          <div className="flex justify-between border-t border-violet/10 pt-1.5 text-xs font-semibold">
            <span>Sisa tagihan</span>
            <span className="num">{formatIDR(remaining)}</span>
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between rounded-2xl bg-violet-soft/50 px-3 py-2.5 text-xs">
        <span className="text-ink/60">Kembalian</span>
        <span className="num font-semibold text-violet">{formatIDR(Math.max(0, paid + current - total))}</span>
      </div>

      {error && <p role="alert" className="mt-3 rounded-xl bg-[#fbeceb] px-3 py-2 text-xs font-medium text-coral">{error}</p>}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onClose} className="btn btn-soft">
          Batal
        </button>
        <button onClick={submit} disabled={busy || !valid} className="btn btn-sun btn-lg">
          {busy ? "Memproses…" : gatewayMethod ? "Buat pembayaran" : "Konfirmasi bayar"}
        </button>
      </div>
    </Overlay>
  );
}

function GatewayModal({ payment, onClose, onPaid }: { payment: GatewayPayment; onClose: () => void; onPaid: (order: ReceiptOrder) => void }) {
  const [cur, setCur] = useState<GatewayPayment>(payment);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const paidRef = useRef(false);

  const check = useCallback(
    async (manual: boolean) => {
      if (paidRef.current) return;
      if (manual) setChecking(true);
      try {
        const res = await fetch(`/api/payments/gateway/status?id=${encodeURIComponent(payment.id)}`, { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (data.payment) setCur(data.payment as GatewayPayment);
          setError(data.syncError || null);
          if (data.paid && data.order && !paidRef.current) {
            paidRef.current = true;
            onPaid(data.order as ReceiptOrder);
            return;
          }
        } else if (manual) {
          setError(data.error || "Gagal mengecek status pembayaran");
        }
      } catch {
        if (manual) setError("Tidak dapat terhubung ke server");
      }
      if (manual) setChecking(false);
    },
    [payment.id, onPaid]
  );

  useEffect(() => {
    if (cur.status !== "PENDING") return;
    const t = setInterval(() => void check(false), 3000);
    return () => clearInterval(t);
  }, [cur.status, check]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const remainingMs = cur.expiryTime ? new Date(cur.expiryTime).getTime() - now : 0;
  const expired = !!cur.expiryTime && remainingMs <= 0;
  const pending = cur.status === "PENDING" && !expired;
  const mm = String(Math.floor(Math.max(0, remainingMs) / 60000)).padStart(2, "0");
  const ss = String(Math.floor((Math.max(0, remainingMs) % 60000) / 1000)).padStart(2, "0");
  const va = cur.vaNumber ? cur.vaNumber.replace(/(.{4})/g, "$1 ").trim() : "";

  async function copyVa() {
    if (!cur.vaNumber) return;
    try {
      await navigator.clipboard.writeText(cur.vaNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard tidak tersedia */
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="display text-xl font-semibold">
            {pending
              ? cur.method === "QRIS"
                ? "Scan QRIS untuk membayar"
                : cur.method === "VA"
                  ? "Transfer ke virtual account"
                  : `Bayar dengan ${cur.method === "GOPAY" ? "GoPay" : "ShopeePay"}`
              : "Pembayaran belum selesai"}
          </h3>
          <p className="mt-1 text-xs text-ink/50">
            {cur.orderNo} · {formatIDR(cur.amount)}
          </p>
        </div>
        <button aria-label="Tutup" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet">
          <X size={15} weight="bold" />
        </button>
      </div>

      {pending && cur.method === "QRIS" && (
        <div className="rounded-2xl bg-violet-soft/50 p-4 text-center">
          {cur.qrUrl && !imgError ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cur.qrUrl}
              alt={`Kode QRIS untuk ${cur.orderNo}`}
              className="mx-auto h-60 w-60 rounded-2xl bg-white object-contain p-2"
              onError={() => setImgError(true)}
            />
          ) : (
            <p className="rounded-2xl border border-dashed border-violet/20 px-4 py-8 text-xs text-ink/55">
              Gambar QR tidak bisa dimuat di sini. Buka tautan QR di tab baru, atau cek status pembayaran.
            </p>
          )}
          {cur.qrUrl && (
            <a href={cur.qrUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[11px] font-semibold text-violet hover:underline">
              Buka gambar QR di tab baru
            </a>
          )}
          <p className="mt-2 text-[11px] text-ink/55">Minta pelanggan scan dengan aplikasi pembayaran yang mendukung QRIS.</p>
        </div>
      )}

      {pending && (cur.method === "GOPAY" || cur.method === "SHOPEEPAY") && (
        <div className="rounded-2xl bg-violet-soft/50 p-4 text-center">
          {cur.qrUrl && !imgError ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cur.qrUrl} alt={`QR ${cur.method} untuk ${cur.orderNo}`} className="mx-auto h-52 w-52 rounded-2xl bg-white object-contain p-2" onError={() => setImgError(true)} />
          ) : null}
          {cur.deeplinkUrl ? (
            <a href={cur.deeplinkUrl} target="_blank" rel="noreferrer" className="btn btn-sun btn-sm mt-2">
              Buka aplikasi {cur.method === "GOPAY" ? "GoPay" : "ShopeePay"}
            </a>
          ) : (
            <p className="text-[11px] text-ink/55">Minta pelanggan scan QR atau buka aplikasi dompet digital dari ponselnya.</p>
          )}
        </div>
      )}

      {pending && cur.method === "VA" && (
        <div className="rounded-2xl bg-violet-soft/50 p-4">
          <p className="text-[11px] font-semibold text-ink/50">Bank {(cur.bank || "").toUpperCase()}</p>
          <p className="num mt-1 text-2xl font-semibold tracking-wide text-violet">{va || "-"}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={copyVa} className="btn btn-ghost btn-sm">
              {copied ? "Nomor VA tersalin" : "Salin nomor VA"}
            </button>
            <span className="text-[11px] text-ink/50">Transfer tepat sesuai nominal {formatIDR(cur.amount)}.</span>
          </div>
        </div>
      )}

      {pending && (
        <div className="mt-3 flex items-center justify-between rounded-2xl bg-violet-soft/40 px-3 py-2.5 text-xs">
          <span className="flex items-center gap-1.5 text-ink/60">
            <ClockCounterClockwise size={14} weight="light" /> Berlaku {mm}:{ss}
          </span>
          <span className="flex items-center gap-1.5 font-semibold text-olive">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-olive" aria-hidden /> Menunggu pembayaran
          </span>
        </div>
      )}

      {!pending && (
        <div className="rounded-2xl bg-[#fbeceb] p-4 text-xs leading-relaxed text-coral">
          {expired || cur.status === "EXPIRED"
            ? "Waktu pembayaran habis. Tagihan tetap tersimpan di daftar Tagihan terbuka; buat pembayaran baru dari kartu tagihan tersebut."
            : cur.status === "CANCELLED"
              ? "Pembayaran ini dibatalkan karena tagihan dilunasi dengan cara lain."
              : "Pembayaran gagal di gateway. Tagihan tetap tersimpan di daftar Tagihan terbuka dan bisa dicoba lagi."}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[#fbeceb] px-3 py-2 text-xs font-medium text-coral">
          {error}
        </p>
      )}

      <p className="mt-3 text-[11px] leading-relaxed text-ink/45">
        Status diperiksa otomatis tiap 3 detik dan lewat webhook Midtrans. Percobaan QRIS/VA yang masih menunggu dibatalkan saat kasir melunasi dengan metode lain.
      </p>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="btn btn-soft">
          Tutup
        </button>
        {pending ? (
          <button type="button" onClick={() => void check(true)} disabled={checking} className="btn btn-sun">
            <ArrowClockwise size={15} weight="light" className={checking ? "animate-spin" : ""} /> {checking ? "Mengecek…" : "Cek status"}
          </button>
        ) : (
          <button type="button" onClick={onClose} className="btn btn-sun">
            Selesai
          </button>
        )}
      </div>
    </Overlay>
  );
}

function ReceiptModal({ order, branchName, paperWidth, onClose }: { order: ReceiptOrder; branchName: string; paperWidth: PaperWidth; onClose: () => void }) {
  const [thermalMsg, setThermalMsg] = useState<string | null>(null);
  const [thermalBusy, setThermalBusy] = useState(false);

  async function printDoc(target: "RECEIPT" | PrintTarget) {
    setThermalBusy(true);
    setThermalMsg(null);
    try {
      const tableName = order.table?.name || order.tableName || null;
      const items = order.items.map((i) => ({
        name: i.name,
        qty: i.qty,
        lineTotal: i.lineTotal,
        notes: i.notes,
        station: i.station,
        options: packageOptionNames(i.packageOptions),
      }));
      const bytes = target === "RECEIPT"
        ? buildReceiptEscPos(
            {
              branchName,
              orderNo: order.orderNo,
              dateText: formatDate(order.createdAt, true),
              channelText: tableName || CHANNELS[order.channel] || order.channel,
              items: order.items.map((i) => ({ name: i.name, qty: i.qty, lineTotal: i.lineTotal })),
              subtotal: order.subtotal,
              discountTotal: order.discountTotal,
              serviceCharge: order.serviceCharge,
              tax: order.tax,
              total: order.total,
              payments: order.payments.map((p) => ({ label: PAYMENT_METHODS.find((m) => m.code === p.method)?.label || p.method, amount: p.amount })),
              change: order.change,
            },
            paperWidth
          )
        : buildOrderBytes(
            {
              branchName,
              orderNo: order.orderNo,
              createdAt: order.createdAt,
              channel: order.channel,
              tableName,
              customerName: order.customerName,
              subtotal: order.subtotal,
              discountTotal: order.discountTotal,
              serviceCharge: order.serviceCharge,
              tax: order.tax,
              total: order.total,
              items,
            },
            target,
            paperWidth
          );
      if (!bytes) {
        setThermalMsg(`Tidak ada item ${target === "RECEIPT" ? "pesanan" : targetItemLabel(target)} pada pesanan ini.`);
        return;
      }
      if (!hasUsbPrinter()) await pairUsbPrinter();
      await sendEscPos(bytes);
      const label = target === "RECEIPT" ? "Struk" : PRINT_TARGETS.find((t) => t.value === target)?.label || "Tiket";
      setThermalMsg(`${label} terkirim ke printer`);
    } catch (e) {
      setThermalMsg(printerErrorMessage(e));
    } finally {
      setThermalBusy(false);
    }
  }

  function print() {
    const rows = order.items
      .map((i) => `<tr><td>${i.qty}× ${i.name}</td><td class="r">${formatIDR(i.lineTotal)}</td></tr>`)
      .join("");
    printHtml(
      `Struk ${order.orderNo}`,
      `<h1>${branchName}</h1><div class="muted">${formatDate(order.createdAt, true)}</div>
      <div class="line"></div>
      <div>${order.orderNo} · ${order.table?.name || order.channel}</div>
      <div class="line"></div>
      <table>${rows}</table>
      <div class="line"></div>
      <table>
        <tr><td>Subtotal</td><td class="r">${formatIDR(order.subtotal)}</td></tr>
        ${order.discountTotal ? `<tr><td>Diskon</td><td class="r">-${formatIDR(order.discountTotal)}</td></tr>` : ""}
        ${order.serviceCharge ? `<tr><td>Service</td><td class="r">${formatIDR(order.serviceCharge)}</td></tr>` : ""}
        <tr><td>PPN</td><td class="r">${formatIDR(order.tax)}</td></tr>
        <tr><td><b>Total</b></td><td class="r"><b>${formatIDR(order.total)}</b></td></tr>
        ${order.payments.map((p) => `<tr><td>${PAYMENT_METHODS.find((m) => m.code === p.method)?.label || p.method}</td><td class="r">${formatIDR(p.amount)}</td></tr>`).join("")}
        <tr><td>Kembali</td><td class="r">${formatIDR(order.change)}</td></tr>
      </table>
      <div class="line"></div><div class="muted">Terima kasih sudah mampir.</div>`
    );
  }

  return (
    <Overlay onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e2f2eb] text-mint">
          <CheckCircle size={24} weight="light" />
        </span>
        <div>
          <h3 className="display text-xl font-semibold">{order.paymentStatus === "PAID" ? "Pembayaran berhasil" : "Pesanan tersimpan"}</h3>
          <p className="text-xs text-ink/50">
            {order.orderNo} · {order.table?.name || order.tableName || order.channel}
          </p>
        </div>
      </div>
      <div className="rounded-2xl bg-violet-soft/50 p-4 text-xs">
        <ul className="space-y-1.5">
          {order.items.map((i, idx) => (
            <li key={idx} className="flex justify-between gap-3">
              <span>
                {i.qty}× {i.name}
                {i.notes ? <span className="text-ink/45"> · {i.notes}</span> : null}
              </span>
              <span className="num">{formatIDR(i.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-1 border-t border-violet/10 pt-2.5">
          {order.discountTotal > 0 && (
            <div className="flex justify-between text-olive">
              <span>Diskon</span>
              <span className="num">−{formatIDR(order.discountTotal)}</span>
            </div>
          )}
          {order.serviceCharge > 0 && (
            <div className="flex justify-between text-ink/55">
              <span>Service</span>
              <span className="num">{formatIDR(order.serviceCharge)}</span>
            </div>
          )}
          <div className="flex justify-between text-ink/55">
            <span>PPN</span>
            <span className="num">{formatIDR(order.tax)}</span>
          </div>
          <div className="flex justify-between font-semibold text-ink">
            <span>Total</span>
            <span className="num">{formatIDR(order.total)}</span>
          </div>
          {order.payments.map((p, idx) => (
            <div key={idx} className="flex justify-between text-ink/55">
              <span>{PAYMENT_METHODS.find((m) => m.code === p.method)?.label || p.method}</span>
              <span className="num">{formatIDR(p.amount)}</span>
            </div>
          ))}
          {order.paymentStatus === "PAID" && (
            <div className="flex justify-between text-mint">
              <span>Kembalian</span>
              <span className="num">{formatIDR(order.change)}</span>
            </div>
          )}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button onClick={() => void printDoc("RECEIPT")} disabled={thermalBusy} className="btn btn-soft">
          <Printer size={15} weight="light" /> {thermalBusy ? "Mengirim…" : "Cetak printer"}
        </button>
        <button onClick={print} className="btn btn-soft">
          <Printer size={15} weight="light" /> Cetak struk
        </button>
        <button onClick={onClose} className="btn btn-sun">
          Pesanan baru
        </button>
      </div>
      <div className="mt-4">
        <p className="mb-2 text-center text-[11px] font-medium text-ink/45">Cetak cek pesanan / bill</p>
        <div className="grid grid-cols-2 gap-2">
          {PRINT_TARGETS.map((t) => (
            <button key={t.value} onClick={() => void printDoc(t.value)} disabled={thermalBusy} className="btn btn-ghost btn-sm justify-center">
              <Printer size={13} weight="light" /> {t.label}
            </button>
          ))}
        </div>
      </div>
      {thermalMsg && <p className="mt-2 text-center text-[11px] text-ink/55">{thermalMsg}</p>}
    </Overlay>
  );
}

function RefundModal({
  orders,
  onClose,
  onDone,
  onError,
}: {
  orders: { id: string; orderNo: string; total: number; paidAt: string | null }[];
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [orderId, setOrderId] = useState(orders[0]?.id || "");
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState("CASH");
  const [amount, setAmount] = useState("");
  const [restock, setRestock] = useState(true);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = orders.find((o) => o.id === orderId);

  async function submit() {
    if (!orderId) return setError("Pilih pesanan yang akan di-refund");
    if (!reason.trim()) return setError("Alasan refund wajib diisi");
    if (!/^\d{4}$/.test(pin)) return setError("PIN manajer wajib diisi (4 digit)");
    setBusy(true);
    setError(null);
    const apr = await fetch("/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ managerPin: pin, purpose: "REFUND", entityId: orderId }),
    });
    const aprData = await apr.json().catch(() => ({}));
    if (!apr.ok) {
      setBusy(false);
      setError(aprData.error || "Persetujuan manajer gagal");
      return;
    }
    const res = await fetch(`/api/orders/${orderId}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, method, restock, approvalToken: aprData.approvalToken, ...(amount !== "" ? { amount: Number(amount) } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "Refund gagal");
      return;
    }
    onDone(
      data.fullyRefunded
        ? `Refund penuh ${selected?.orderNo || ""} berhasil · jurnal ${data.journalNo || "-"}`
        : `Refund sebagian ${selected?.orderNo || ""} berhasil · sisa ${formatIDR(data.remaining || 0)}`
    );
  }

  return (
    <Overlay onClose={onClose}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="display text-xl font-semibold">Refund pesanan</h3>
          <p className="mt-1 text-xs text-ink/50">Refund penuh atau sebagian dengan persetujuan PIN manajer. Jurnal balik dibuat otomatis; stok kembali hanya untuk refund penuh.</p>
        </div>
        <button aria-label="Tutup" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet">
          <X size={15} weight="bold" />
        </button>
      </div>
      <div className="space-y-3">
        <label className="block">
          <span className="field-label">Pesanan lunas</span>
          <select className="select !py-2 !text-xs" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
            {orders.length === 0 && <option value="">Belum ada pesanan lunas</option>}
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNo} · {formatIDR(o.total)}{o.paidAt ? ` · ${formatDate(o.paidAt, true)}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="field-label">Alasan</span>
          <input className="input !py-2 !text-xs" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: salah input / komplain pelanggan" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className="field-label">Dana dikembalikan via</span>
            <select className="select !py-2 !text-xs" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="CASH">Tunai</option>
              <option value="TRANSFER">Transfer bank</option>
              <option value="MIDTRANS">Refund lewat Midtrans (gateway)</option>
            </select>
          </label>
          <label>
            <span className="field-label">PIN manajer</span>
            <input className="input num !py-2 !text-xs" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder="4 digit" />
          </label>
        </div>
        <label className="block">
          <span className="field-label">Jumlah refund sebagian (Rp, kosongkan untuk penuh)</span>
          <input type="number" min={0} className="input num !py-2 !text-xs" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={selected ? `Penuh: ${formatIDR(selected.total)}` : "0"} />
        </label>
        <label className="flex items-center gap-2 text-xs text-ink/70">
          <input type="checkbox" className="h-4 w-4 accent-[#342c76]" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
          Kembalikan stok bahan ke cabang (hanya berlaku untuk refund penuh)
        </label>
        {selected && <p className="rounded-2xl bg-violet-soft/50 px-3 py-2 text-[11px] text-ink/60">Total pesanan: <span className="num font-semibold text-violet">{formatIDR(selected.total)}</span>{amount !== "" ? <> · refund: <span className="num font-semibold text-violet">{formatIDR(Number(amount) || 0)}</span></> : null}</p>}
        {error && <p role="alert" className="rounded-xl bg-[#fbeceb] px-3 py-2 text-xs font-medium text-coral">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button onClick={onClose} className="btn btn-soft">Batal</button>
          <button onClick={submit} disabled={busy || orders.length === 0} className="btn btn-sun">{busy ? "Memproses…" : "Refund pesanan"}</button>
        </div>
      </div>
    </Overlay>
  );
}

function ShiftOpenModal({ branchId, onClose, onDone, notify }: { branchId: string; onClose: () => void; onDone: () => void; notify: (k: "ok" | "err", m: string) => void }) {
  const [openingCash, setOpeningCash] = useState("1000000");
  const [terminal, setTerminal] = useState("POS-1");
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    const res = await fetch("/api/pos/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "open", branchId, openingCash: Number(openingCash) || 0, terminal }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return notify("err", data.error || "Gagal membuka shift");
    notify("ok", "Shift dibuka");
    onDone();
  }
  return (
    <Overlay onClose={onClose}>
      <h3 className="display text-xl font-semibold">Buka shift</h3>
      <p className="mt-1 text-xs text-ink/50">Catat kas awal di laci kasir. Penjualan tunai, refund, dan kas keluar selama shift dihitung saat tutup shift.</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <label>
          <span className="field-label">Kas awal (Rp)</span>
          <input type="number" className="input num" value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} />
        </label>
        <label>
          <span className="field-label">Terminal / laci</span>
          <input className="input" value={terminal} onChange={(e) => setTerminal(e.target.value)} placeholder="POS-1 / Laci Kasir" />
        </label>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onClose} className="btn btn-soft">
          Batal
        </button>
        <button onClick={submit} disabled={busy} className="btn btn-sun">
          {busy ? "Membuka…" : "Buka shift"}
        </button>
      </div>
    </Overlay>
  );
}

function ShiftCloseModal({ shift, branchId, paperWidth, onClose, onDone, notify }: { shift: ShiftData; branchId: string; paperWidth: PaperWidth; onClose: () => void; onDone: () => void; notify: (k: "ok" | "err", m: string) => void }) {
  const [closingCash, setClosingCash] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ summary: { orders: number; cashSales: number; expectedCash: number; difference: number }; report?: ShiftReportData } | null>(null);

  async function submit() {
    setBusy(true);
    const res = await fetch("/api/pos/shifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "close", branchId, closingCash: Number(closingCash) || 0, notes }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return notify("err", data.error || "Gagal menutup shift");
    setResult(data);
    notify("ok", "Shift ditutup dan setoran direkonsiliasi");
  }

  if (result) {
    const s = result.summary;
    const r = result.report;
    return (
      <Overlay onClose={onDone}>
        <h3 className="display text-xl font-semibold">Rekap tutup shift (Z)</h3>
        <div className="mt-4 space-y-2 rounded-2xl bg-violet-soft/50 p-4 text-sm">
          <div className="flex justify-between"><span className="text-ink/55">Transaksi dibayar</span><span className="num font-semibold">{s.orders}</span></div>
          <div className="flex justify-between"><span className="text-ink/55">Penjualan</span><span className="num font-semibold">{formatIDR(r?.salesTotal ?? s.cashSales)}</span></div>
          <div className="flex justify-between"><span className="text-ink/55">Tunai masuk</span><span className="num font-semibold">{formatIDR(s.cashSales)}</span></div>
          {(r?.cashRefunds || 0) > 0 && <div className="flex justify-between"><span className="text-ink/55">Refund tunai</span><span className="num font-semibold">−{formatIDR(r?.cashRefunds || 0)}</span></div>}
          {(r?.cashIn || 0) > 0 && <div className="flex justify-between"><span className="text-ink/55">Kas masuk lain</span><span className="num font-semibold">+{formatIDR(r?.cashIn || 0)}</span></div>}
          {(r?.cashOut || 0) > 0 && <div className="flex justify-between"><span className="text-ink/55">Kas keluar / setoran</span><span className="num font-semibold">−{formatIDR(r?.cashOut || 0)}</span></div>}
          <div className="flex justify-between"><span className="text-ink/55">Kas seharusnya</span><span className="num font-semibold">{formatIDR(s.expectedCash)}</span></div>
          <div className="flex justify-between"><span className="text-ink/55">Kas dihitung</span><span className="num font-semibold">{formatIDR(Number(closingCash) || 0)}</span></div>
          <div className={`flex justify-between border-t border-violet/10 pt-2 font-semibold ${s.difference < 0 ? "text-coral" : s.difference > 0 ? "text-olive" : "text-mint"}`}>
            <span>Selisih</span>
            <span className="num">{formatIDR(s.difference)}</span>
          </div>
        </div>
        {r && r.payments.length > 0 && (
          <div className="mt-3 rounded-2xl border border-violet/8 p-3 text-[11px] text-ink/60">
            <p className="mb-1 font-semibold text-ink/70">Rincian per metode bayar</p>
            {r.payments.map((p) => (
              <div key={p.method} className="flex justify-between"><span>{p.label} ({p.count}x)</span><span className="num">{formatIDR(p.amount)}</span></div>
            ))}
          </div>
        )}
        {r && <button onClick={() => void outputShiftReport(r, paperWidth)} className="btn btn-soft mt-3 w-full"><Printer size={14} weight="light" /> Cetak laporan Z</button>}
        <button onClick={onDone} className="btn btn-sun mt-2 w-full">Selesai</button>
      </Overlay>
    );
  }

  return (
    <Overlay onClose={onClose}>
      <h3 className="display text-xl font-semibold">Tutup shift</h3>
      <p className="mt-1 text-xs text-ink/50">
        Dibuka {formatTime(shift.openedAt)} · kas awal {formatIDR(shift.openingCash)}{shift.terminal ? ` · ${shift.terminal}` : ""}. Masukkan jumlah uang tunai fisik di laci.
      </p>
      <label className="mt-4 block">
        <span className="field-label">Kas dihitung (Rp)</span>
        <input type="number" className="input num" value={closingCash} onChange={(e) => setClosingCash(e.target.value)} placeholder="0" />
      </label>
      <label className="mt-3 block">
        <span className="field-label">Catatan (opsional)</span>
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Contoh: selisih karena kembalian" />
      </label>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onClose} className="btn btn-soft">
          Batal
        </button>
        <button onClick={submit} disabled={busy || closingCash === ""} className="btn btn-sun">
          {busy ? "Menutup…" : "Tutup & rekonsiliasi"}
        </button>
      </div>
    </Overlay>
  );
}

function ShiftHistoryModal({ shifts, branchName, branchId, paperWidth, onClose }: { shifts: ClosedShift[]; branchName: string; branchId: string; paperWidth: PaperWidth; onClose: () => void }) {
  async function printRecap(s: ClosedShift) {
    try {
      const res = await fetch(`/api/pos/shifts/report?branchId=${encodeURIComponent(branchId)}&shiftId=${encodeURIComponent(s.id)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.report) {
        await outputShiftReport(data.report as ShiftReportData, paperWidth);
        return;
      }
    } catch {
      /* pakai ringkasan lokal */
    }
    printHtml(
      `Rekap shift ${formatDate(s.closedAt || s.openedAt)}`,
      `<h1>${branchName}</h1><div class="muted">Rekap shift ${s.user}${s.terminal ? ` · ${s.terminal}` : ""}</div><div class="line"></div>
      <table>
        <tr><td>Buka</td><td class="r">${formatDate(s.openedAt, true)}</td></tr>
        <tr><td>Tutup</td><td class="r">${s.closedAt ? formatDate(s.closedAt, true) : "-"}</td></tr>
        <tr><td>Jumlah transaksi</td><td class="r">${s.orderCount}</td></tr>
        <tr><td>Total penjualan</td><td class="r">${formatIDR(s.salesTotal)}</td></tr>
        <tr><td>Kas awal</td><td class="r">${formatIDR(s.openingCash)}</td></tr>
        <tr><td>Kas seharusnya</td><td class="r">${formatIDR(s.expectedCash || 0)}</td></tr>
        <tr><td>Kas dihitung</td><td class="r">${formatIDR(s.closingCash || 0)}</td></tr>
        <tr><td><b>Selisih</b></td><td class="r"><b>${formatIDR(s.difference || 0)}</b></td></tr>
      </table>`
    );
  }
  return (
    <Overlay onClose={onClose} wide>
      <div className="mb-4 flex items-start justify-between">
        <div>
          <h3 className="display text-xl font-semibold">Riwayat shift</h3>
          <p className="mt-1 text-xs text-ink/50">Shift tertutup terakhir di {branchName}. Cetak ulang laporan Z kapan saja.</p>
        </div>
        <button aria-label="Tutup" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet">
          <X size={15} weight="bold" />
        </button>
      </div>
      {shifts.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-violet/15 px-4 py-8 text-center text-sm text-ink/45">Belum ada shift tertutup.</p>
      ) : (
        <div className="space-y-2.5">
          {shifts.map((s) => (
            <div key={s.id} className="flex flex-col gap-3 rounded-2xl border border-violet/8 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold">{s.closedAt ? formatDate(s.closedAt, true) : "-"}</p>
                <p className="text-[11px] text-ink/50">
                  {s.user}{s.terminal ? ` · ${s.terminal}` : ""} · {s.orderCount} transaksi · penjualan {formatIDR(s.salesTotal)}
                </p>
                <p className="num mt-1 text-[11px] text-ink/60">
                  Kas awal {formatIDR(s.openingCash)} · seharusnya {formatIDR(s.expectedCash || 0)} · dihitung {formatIDR(s.closingCash || 0)} · selisih{" "}
                  <span className={(s.difference || 0) < 0 ? "font-semibold text-coral" : "font-semibold text-mint"}>{formatIDR(s.difference || 0)}</span>
                </p>
              </div>
              <button onClick={() => void printRecap(s)} className="btn btn-soft btn-sm shrink-0">
                <Printer size={14} weight="light" /> Cetak laporan Z
              </button>
            </div>
          ))}
        </div>
      )}
    </Overlay>
  );
}

function XReportModal({
  shift,
  branchId,
  staff,
  currentUserId,
  paperWidth,
  notify,
  onClose,
  onShiftChanged,
}: {
  shift: ShiftData;
  branchId: string;
  staff: { id: string; name: string; role: string }[];
  currentUserId: string;
  paperWidth: PaperWidth;
  notify: (k: "ok" | "err", m: string) => void;
  onClose: () => void;
  onShiftChanged: () => void;
}) {
  const [report, setReport] = useState<ShiftReportData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveKind, setMoveKind] = useState<"IN" | "OUT">("OUT");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [isDeposit, setIsDeposit] = useState(false);
  const [targetUserId, setTargetUserId] = useState("");
  const [handoverCash, setHandoverCash] = useState("");

  const load = async () => {
    try {
      const res = await fetch(`/api/pos/shifts/report?branchId=${encodeURIComponent(branchId)}&shiftId=${encodeURIComponent(shift.id)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Gagal memuat laporan shift");
        return;
      }
      setReport(data.report as ShiftReportData);
      setError(null);
    } catch {
      setError("Tidak dapat terhubung ke server");
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shift.id]);

  async function postShift(body: Record<string, unknown>, okMsg: string, done?: () => void) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/pos/shifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId, ...body }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "Gagal memproses");
      return;
    }
    notify("ok", okMsg);
    setAmount("");
    setNote("");
    setHandoverCash("");
    if (done) done();
    else void load();
  }

  async function submitCashMove() {
    if (!amount || Number(amount) <= 0) return setError("Jumlah kas harus lebih dari 0");
    await postShift(
      isDeposit ? { action: "deposit", amount: Number(amount), note } : { action: "cash-move", kind: moveKind, amount: Number(amount), note },
      isDeposit ? "Setoran kas dicatat" : "Kas shift diperbarui"
    );
    setIsDeposit(false);
  }

  async function submitHandover() {
    if (!targetUserId) return setError("Pilih kasir tujuan serah terima");
    await postShift(
      { action: "handover", targetUserId, ...(handoverCash !== "" ? { closingCash: Number(handoverCash) } : {}) },
      "Shift diserahkan; kasir tujuan sudah bisa mulai",
      onShiftChanged
    );
  }

  return (
    <Overlay onClose={onClose} wide>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="display text-xl font-semibold">Laporan X (shift terbuka)</h3>
          <p className="mt-1 text-xs text-ink/50">
            {report ? `${report.userName}${report.terminal ? ` · ${report.terminal}` : ""} · buka ${formatDate(report.openedAt, true)}` : "Memuat rekap…"}
          </p>
        </div>
        <button aria-label="Tutup" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet">
          <X size={15} weight="bold" />
        </button>
      </div>

      {error && <p role="alert" className="mb-3 rounded-xl bg-[#fbeceb] px-3 py-2 text-xs font-medium text-coral">{error}</p>}

      {report && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2 rounded-2xl bg-violet-soft/50 p-4 text-xs">
            <div className="flex justify-between"><span className="text-ink/55">Transaksi</span><span className="num font-semibold">{report.paidOrders}</span></div>
            <div className="flex justify-between"><span className="text-ink/55">Penjualan</span><span className="num font-semibold">{formatIDR(report.salesTotal)}</span></div>
            <div className="flex justify-between"><span className="text-ink/55">Diskon</span><span className="num">−{formatIDR(report.discounts)}</span></div>
            <div className="flex justify-between"><span className="text-ink/55">Void</span><span className="num">{report.voids}x · {formatIDR(report.voidTotal)}</span></div>
            <div className="flex justify-between border-t border-violet/10 pt-2"><span className="text-ink/55">Kas awal</span><span className="num">{formatIDR(report.openingCash)}</span></div>
            <div className="flex justify-between"><span className="text-ink/55">Tunai masuk</span><span className="num">+{formatIDR(report.cashSales)}</span></div>
            <div className="flex justify-between"><span className="text-ink/55">Refund tunai</span><span className="num">−{formatIDR(report.cashRefunds)}</span></div>
            <div className="flex justify-between"><span className="text-ink/55">Kas masuk lain</span><span className="num">+{formatIDR(report.cashIn)}</span></div>
            <div className="flex justify-between"><span className="text-ink/55">Kas keluar / setoran</span><span className="num">−{formatIDR(report.cashOut)}</span></div>
            <div className="flex justify-between border-t border-violet/10 pt-2 text-sm font-semibold"><span>Kas seharusnya</span><span className="num text-violet">{formatIDR(report.expectedCash)}</span></div>
            {report.payments.length > 0 && (
              <div className="border-t border-violet/10 pt-2">
                <p className="mb-1 font-semibold text-ink/70">Per metode bayar</p>
                {report.payments.map((p) => (
                  <div key={p.method} className="flex justify-between"><span>{p.label} ({p.count}x)</span><span className="num">{formatIDR(p.amount)}</span></div>
                ))}
              </div>
            )}
            {report.cashMoves.length > 0 && (
              <div className="border-t border-violet/10 pt-2">
                <p className="mb-1 font-semibold text-ink/70">Kas keluar/masuk</p>
                {report.cashMoves.map((m) => (
                  <div key={m.id} className="flex justify-between gap-2"><span className="truncate">{m.kind === "IN" ? "+" : "−"} {m.category}{m.note ? ` · ${m.note}` : ""}</span><span className="num">{formatIDR(m.amount)}</span></div>
                ))}
              </div>
            )}
            <button onClick={() => void outputShiftReport(report, paperWidth)} className="btn btn-soft btn-sm mt-2 w-full">
              <Printer size={14} weight="light" /> Cetak laporan X
            </button>
          </div>

          <div className="space-y-3">
            <div className="rounded-2xl border border-violet/8 p-3.5">
              <p className="text-xs font-semibold">Kas masuk / keluar & setoran</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Jenis</span>
                  <select className="select !py-1.5 !text-xs" value={isDeposit ? "DEPOSIT" : moveKind} onChange={(e) => { if (e.target.value === "DEPOSIT") { setIsDeposit(true); setMoveKind("OUT"); } else { setIsDeposit(false); setMoveKind(e.target.value as "IN" | "OUT"); } }}>
                    <option value="OUT">Kas keluar kecil</option>
                    <option value="IN">Kas masuk</option>
                    <option value="DEPOSIT">Setoran ke bank</option>
                  </select>
                </label>
                <label>
                  <span className="field-label">Jumlah (Rp)</span>
                  <input type="number" min={0} className="input num !py-1.5 !text-xs" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </label>
              </div>
              <label className="mt-2 block">
                <span className="field-label">Catatan</span>
                <input className="input !py-1.5 !text-xs" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: beli es batu / setoran BCA" />
              </label>
              <button onClick={submitCashMove} disabled={busy} className="btn btn-soft btn-sm mt-2 w-full">{busy ? "Memproses…" : isDeposit ? "Catat setoran" : "Simpan kas"}</button>
            </div>

            {staff.filter((s) => s.id !== currentUserId).length > 0 && (
              <div className="rounded-2xl border border-violet/8 p-3.5">
                <p className="text-xs font-semibold">Serah terima shift ke kasir lain</p>
                <p className="mt-1 text-[11px] text-ink/50">Shift Anda ditutup dan kasir tujuan langsung membuka shift dengan kas akhir yang sama.</p>
                <label className="mt-2 block">
                  <span className="field-label">Kasir tujuan</span>
                  <select className="select !py-1.5 !text-xs" value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)}>
                    <option value="">Pilih kasir…</option>
                    {staff.filter((s) => s.id !== currentUserId).map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </label>
                <label className="mt-2 block">
                  <span className="field-label">Kas dihitung saat serah terima (opsional)</span>
                  <input type="number" min={0} className="input num !py-1.5 !text-xs" value={handoverCash} onChange={(e) => setHandoverCash(e.target.value)} placeholder={`Otomatis: ${formatIDR(report.expectedCash)}`} />
                </label>
                <button onClick={submitHandover} disabled={busy || !targetUserId} className="btn btn-sun btn-sm mt-2 w-full">{busy ? "Memproses…" : "Serahkan shift"}</button>
              </div>
            )}
          </div>
        </div>
      )}

      <button onClick={onClose} className="btn btn-ghost mt-4 w-full">Tutup</button>
    </Overlay>
  );
}

function VoidOrderModal({ order, onClose, onDone, onError }: { order: OpenOrder; onClose: () => void; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  const [reason, setReason] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!reason.trim()) return onError("Alasan pembatalan wajib diisi");
    if (!/^\d{4}$/.test(pin)) return onError("PIN manajer wajib 4 digit");
    setBusy(true);
    const apr = await fetch("/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ managerPin: pin, purpose: "VOID", entityId: order.id }),
    });
    const aprData = await apr.json().catch(() => ({}));
    if (!apr.ok) {
      setBusy(false);
      return onError(aprData.error || "Persetujuan manajer gagal");
    }
    const res = await fetch(`/api/orders/${order.id}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, approvalToken: aprData.approvalToken }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return onError(data.error || "Gagal membatalkan pesanan");
    onDone(`Tagihan ${order.orderNo} dibatalkan. Stok bahan dikembalikan ${formatIDR(data.restockCost || 0)}`);
  }

  return (
    <Overlay onClose={onClose}>
      <h3 className="display text-xl font-semibold">Void tagihan {order.orderNo}</h3>
      <p className="mt-1 text-xs leading-relaxed text-ink/50">
        Hanya untuk tagihan belum dibayar. Stok bahan (termasuk isi paket) dikembalikan, meja dilepas, dan QRIS/VA pending dibatalkan. Butuh PIN manajer.
      </p>
      <div className="mt-4 space-y-3">
        <label className="block">
          <span className="field-label">Alasan pembatalan</span>
          <input className="input !py-2 !text-xs" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: tamu batal / salah input" />
        </label>
        <label className="block">
          <span className="field-label">PIN manajer</span>
          <input className="input num !py-2 !text-xs" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder="4 digit" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={onClose} className="btn btn-soft">Batal</button>
          <button onClick={submit} disabled={busy} className="btn btn-danger">{busy ? "Memproses…" : "Void tagihan"}</button>
        </div>
      </div>
    </Overlay>
  );
}

function SplitModal({ order, onClose, onDone, onError }: { order: OpenOrder; onClose: () => void; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const selectedTotal = order.items.filter((i) => ids.includes(i.id)).reduce((s, i) => s + i.unitPrice * i.qty, 0);

  async function submit() {
    if (ids.length === 0) return onError("Pilih item yang akan dipisah");
    setBusy(true);
    const res = await fetch(`/api/orders/${order.id}/split`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemIds: ids }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return onError(data.error || "Gagal memisah tagihan");
    onDone(`Tagihan dipisah. Pesanan baru ${data.created.orderNo} dengan total ${formatIDR(data.created.total)}`);
  }

  return (
    <Overlay onClose={onClose}>
      <h3 className="display text-xl font-semibold">Pisah tagihan</h3>
      <p className="mt-1 text-xs text-ink/50">Pilih item yang pindah ke tagihan baru. Minimal satu item tetap di tagihan asal.</p>
      <div className="mt-4 space-y-2">
        {order.items.map((i) => {
          const checked = ids.includes(i.id);
          return (
            <label key={i.id} className={`flex cursor-pointer items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-xs transition-colors ${checked ? "border-violet bg-violet-soft" : "border-violet/10"}`}>
              <span className="flex items-center gap-2.5">
                <input type="checkbox" className="h-4 w-4 accent-[#342c76]" checked={checked} onChange={(e) => setIds((prev) => (e.target.checked ? [...prev, i.id] : prev.filter((x) => x !== i.id)))} />
                <span className="font-medium">
                  {i.qty}× {i.name}
                </span>
              </span>
              <span className="num text-ink/60">{formatIDR(i.unitPrice * i.qty)}</span>
            </label>
          );
        })}
      </div>
      <div className="mt-3 flex justify-between rounded-2xl bg-violet-soft/60 px-3.5 py-2.5 text-xs font-semibold">
        <span>Subtotal dipisah</span>
        <span className="num">{formatIDR(selectedTotal)}</span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onClose} className="btn btn-soft">
          Batal
        </button>
        <button onClick={submit} disabled={busy} className="btn btn-sun">
          {busy ? "Memisah…" : "Pisah tagihan"}
        </button>
      </div>
    </Overlay>
  );
}

function LinkTableModal({ tables, onClose, onDone, onError }: { tables: TableData[]; onClose: () => void; onDone: (groupCode: string) => void; onError: (msg: string) => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (ids.length < 2) return onError("Pilih minimal dua meja");
    setBusy(true);
    const res = await fetch("/api/tables", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tableIds: ids }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return onError(data.error || "Gagal menggabung meja");
    onDone(data.groupCode);
  }

  return (
    <Overlay onClose={onClose}>
      <h3 className="display text-xl font-semibold">Gabung meja</h3>
      <p className="mt-1 text-xs text-ink/50">Meja yang dipilih mendapat kode grup yang sama sehingga bisa satu tagihan.</p>
      <div className="mt-4 grid max-h-[45dvh] grid-cols-2 gap-2 overflow-y-auto">
        {tables.map((t) => {
          const checked = ids.includes(t.id);
          return (
            <label key={t.id} className={`flex cursor-pointer items-center gap-2 rounded-2xl border px-3 py-2.5 text-xs transition-colors ${checked ? "border-violet bg-violet-soft" : "border-violet/10"}`}>
              <input type="checkbox" className="h-4 w-4 accent-[#342c76]" checked={checked} onChange={(e) => setIds((prev) => (e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id)))} />
              <span className="font-medium">{t.name}</span>
              <span className="ml-auto text-[10px] text-ink/40">{t.area}</span>
            </label>
          );
        })}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onClose} className="btn btn-soft">
          Batal
        </button>
        <button onClick={submit} disabled={busy} className="btn btn-sun">
          {busy ? "Menggabung…" : "Gabung meja"}
        </button>
      </div>
    </Overlay>
  );
}
