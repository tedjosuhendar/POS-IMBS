/**
 * Pembuat perintah ESC/POS murni untuk printer termal 58 mm (32 kolom) dan 80 mm (48 kolom).
 * Tidak menyentuh perangkat; dipakai oleh helper WebUSB di browser.
 */
const ESC = 0x1b;
const GS = 0x1d;

export type PaperWidth = 32 | 48;
export const PAPER_WIDTHS: { value: PaperWidth; label: string }[] = [
  { value: 32, label: "58 mm (32 kolom)" },
  { value: 48, label: "80 mm (48 kolom)" },
];

/** Stasiun produksi untuk membagi tiket cetak: dapur (makanan), bar (minuman), atau keduanya. */
export type Station = "KITCHEN" | "BAR" | "BOTH";
export const STATIONS: { value: Station; label: string }[] = [
  { value: "KITCHEN", label: "Dapur (makanan)" },
  { value: "BAR", label: "Bar (minuman)" },
  { value: "BOTH", label: "Dapur & bar" },
];

export type TicketTarget = "FOOD" | "DRINK" | "CHECKER";
export type PrintTarget = TicketTarget | "BILL";
export const PRINT_TARGETS: { value: PrintTarget; label: string }[] = [
  { value: "FOOD", label: "Cek dapur (makanan)" },
  { value: "DRINK", label: "Cek bar (minuman)" },
  { value: "CHECKER", label: "Cek checker" },
  { value: "BILL", label: "Bill pelanggan" },
];
export const TICKET_TITLES: Record<TicketTarget, string> = {
  FOOD: "TIKET DAPUR",
  DRINK: "TIKET BAR",
  CHECKER: "CEK PESANAN",
};

/** Label item untuk pesan kosong: tiket dapur/bar/checker. */
export function targetItemLabel(target: PrintTarget): string {
  return target === "FOOD" ? "makanan" : target === "DRINK" ? "minuman" : "pesanan";
}

function ascii(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e\n]/g, "");
}

export class EscPosBuilder {
  private bytes: number[] = [];
  private width: PaperWidth;

  constructor(width: PaperWidth = 32) {
    this.width = width;
    this.bytes.push(ESC, 0x40); // init
  }

  raw(...b: number[]) {
    this.bytes.push(...b);
    return this;
  }

  align(a: "left" | "center" | "right") {
    this.bytes.push(ESC, 0x61, a === "left" ? 0 : a === "center" ? 1 : 2);
    return this;
  }

  bold(on: boolean) {
    this.bytes.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  double(on: boolean) {
    this.bytes.push(GS, 0x21, on ? 0x11 : 0x00);
    return this;
  }

  text(s: string) {
    const clean = ascii(s);
    for (let i = 0; i < clean.length; i++) this.bytes.push(clean.charCodeAt(i));
    return this;
  }

  line(s = "") {
    this.text(s);
    this.bytes.push(0x0a);
    return this;
  }

  rule(char = "-") {
    return this.line(char.repeat(this.width));
  }

  row(left: string, right: string) {
    const l = ascii(left);
    const r = ascii(right);
    const space = Math.max(1, this.width - l.length - r.length);
    return this.line(`${l}${" ".repeat(space)}${r}`);
  }

  feed(n = 2) {
    this.bytes.push(ESC, 0x64, n);
    return this;
  }

  cut() {
    this.bytes.push(GS, 0x56, 0x42, 0x00);
    return this;
  }

  build() {
    return new Uint8Array(this.bytes);
  }
}

const rp = (n: number) => `${Math.round(n).toLocaleString("id-ID")}`;

export type EscReceipt = {
  branchName: string;
  orderNo: string;
  dateText: string;
  channelText: string;
  items: { name: string; qty: number; lineTotal: number }[];
  subtotal: number;
  discountTotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
  payments: { label: string; amount: number }[];
  change: number;
  footer?: string;
};

export function buildReceiptEscPos(r: EscReceipt, width: PaperWidth = 32) {
  const b = new EscPosBuilder(width);
  b.align("center").bold(true).double(true).line(r.branchName).double(false).bold(false);
  b.line(r.dateText).line(r.orderNo).line(r.channelText).rule();
  b.align("left");
  for (const i of r.items) {
    b.line(`${i.qty}x ${i.name}`);
    b.row("", rp(i.lineTotal));
  }
  b.rule();
  b.row("Subtotal", rp(r.subtotal));
  if (r.discountTotal) b.row("Diskon", `-${rp(r.discountTotal)}`);
  if (r.serviceCharge) b.row("Service", rp(r.serviceCharge));
  b.row("PPN", rp(r.tax));
  b.bold(true).row("TOTAL", rp(r.total)).bold(false);
  for (const p of r.payments) b.row(p.label, rp(p.amount));
  b.row("Kembali", rp(r.change));
  b.rule();
  b.align("center").line(r.footer || "Terima kasih sudah mampir.").feed(2).cut();
  return b.build();
}

export type EscKitchenTicket = {
  branchName: string;
  orderNo: string;
  channelText: string;
  tableName?: string | null;
  customerName?: string | null;
  createdAtText: string;
  items: { name: string; qty: number; notes?: string | null; options?: string[]; station?: string | null }[];
  notes?: string | null;
  title?: string;
  checklist?: boolean;
};

export function buildKitchenTicketEscPos(t: EscKitchenTicket, width: PaperWidth = 32) {
  const b = new EscPosBuilder(width);
  b.align("center").bold(true).double(true).line(t.title || "TIKET DAPUR").double(false).bold(false);
  b.line(t.branchName).rule().align("left");
  b.bold(true).line(t.orderNo).bold(false);
  b.line(`${t.channelText}${t.tableName ? ` - ${t.tableName}` : ""}`);
  if (t.customerName) b.line(`Tamu: ${t.customerName}`);
  b.line(t.createdAtText).rule();
  for (const i of t.items) {
    b.bold(true).line(`${t.checklist ? "[ ] " : ""}${i.qty}x ${i.name}`).bold(false);
    if (i.options?.length) b.line(`  Isi: ${i.options.join(", ")}`);
    if (i.notes) b.line(`  Catatan: ${i.notes}`);
  }
  if (t.notes) {
    b.rule();
    b.bold(true).line(`CATATAN: ${t.notes}`).bold(false);
  }
  b.rule().align("center").line("Segera siapkan").feed(2).cut();
  return b.build();
}

/** Saring item sesuai stasiun cetak. CHECKER dan BILL memuat semua item. */
function itemsForPrintTarget<T extends { station?: string | null }>(items: T[], target: PrintTarget): T[] {
  if (target === "CHECKER" || target === "BILL") return items;
  if (target === "FOOD") {
    return items.filter((i) => {
      const s = i.station || "KITCHEN";
      return s === "KITCHEN" || s === "BOTH";
    });
  }
  return items.filter((i) => i.station === "BAR" || i.station === "BOTH");
}

/** Tiket produksi untuk tim dapur/bar atau checker; null bila tidak ada item yang cocok. */
export function buildTicketForTarget(t: EscKitchenTicket, target: TicketTarget, width: PaperWidth = 32): Uint8Array | null {
  const items = itemsForPrintTarget(t.items, target);
  if (items.length === 0) return null;
  return buildKitchenTicketEscPos({ ...t, items, title: TICKET_TITLES[target], checklist: target === "CHECKER" }, width);
}

export type EscBill = {
  branchName: string;
  orderNo: string;
  dateText: string;
  tableText?: string | null;
  customerName?: string | null;
  items: { name: string; qty: number; lineTotal: number; notes?: string | null; options?: string[] }[];
  subtotal: number;
  discountTotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
  footer?: string;
};

export type EscShiftReport = {
  title: "X" | "Z";
  branchName: string;
  userName: string;
  terminal?: string | null;
  openedAtText: string;
  closedAtText?: string | null;
  printedAtText: string;
  handoverFromName?: string | null;
  openingCash: number;
  salesTotal: number;
  paidOrders: number;
  discounts: number;
  serviceCharge: number;
  tax: number;
  voids: number;
  voidTotal: number;
  cashSales: number;
  cashRefunds: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  closingCash?: number | null;
  difference?: number | null;
  payments: { label: string; amount: number; count?: number }[];
  cashMoves?: { kind: "IN" | "OUT"; category: string; amount: number; note?: string | null }[];
  footer?: string;
};

/** Laporan X (shift terbuka) atau Z (shift tertutup) untuk printer termal. */
export function buildShiftReportEscPos(r: EscShiftReport, width: PaperWidth = 32) {
  const b = new EscPosBuilder(width);
  b.align("center").bold(true).double(true).line(`LAPORAN ${r.title} SHIFT`).double(false).bold(false);
  b.line(r.branchName).rule().align("left");
  b.line(`Kasir: ${r.userName}`);
  if (r.terminal) b.line(`Terminal: ${r.terminal}`);
  if (r.handoverFromName) b.line(`Serah terima dari: ${r.handoverFromName}`);
  b.line(`Buka: ${r.openedAtText}`);
  b.line(`Tutup: ${r.closedAtText || "(masih terbuka)"}`);
  b.line(`Cetak: ${r.printedAtText}`).rule();
  b.row("Transaksi", String(r.paidOrders));
  b.row("Penjualan", rp(r.salesTotal));
  b.row("Diskon", `-${rp(r.discounts)}`);
  b.row("Service", rp(r.serviceCharge));
  b.row("PPN", rp(r.tax));
  b.rule();
  if (r.payments.length === 0) b.line("Belum ada pembayaran");
  for (const p of r.payments) b.row(`${p.label}${p.count ? ` (${p.count})` : ""}`, rp(p.amount));
  b.rule();
  b.row("Kas awal", rp(r.openingCash));
  b.row("Tunai masuk", rp(r.cashSales));
  if (r.cashRefunds) b.row("Refund tunai", `-${rp(r.cashRefunds)}`);
  for (const m of r.cashMoves || []) {
    b.row(`${m.kind === "IN" ? "Kas masuk" : "Kas keluar"} ${m.category}`, `${m.kind === "IN" ? "+" : "-"}${rp(m.amount)}`);
  }
  if (r.cashIn && !(r.cashMoves || []).length) b.row("Kas masuk lain", rp(r.cashIn));
  if (r.cashOut && !(r.cashMoves || []).length) b.row("Kas keluar lain", `-${rp(r.cashOut)}`);
  b.bold(true).row("KAS SEHARUSNYA", rp(r.expectedCash)).bold(false);
  if (r.closingCash != null) {
    b.row("Kas dihitung", rp(r.closingCash));
    b.bold(true).row("Selisih", rp(r.difference || 0)).bold(false);
  }
  b.rule();
  b.row("Void", `${r.voids}x (${rp(r.voidTotal)})`);
  b.align("center").line(r.footer || (r.title === "X" ? "Laporan sementara - shift belum ditutup" : "Simpan sebagai bukti tutup shift")).feed(2).cut();
  return b.build();
}

/** Bill untuk pelanggan (belum termasuk pembayaran). */
export function buildBillEscPos(bill: EscBill, width: PaperWidth = 32) {
  const b = new EscPosBuilder(width);
  b.align("center").bold(true).double(true).line("BILL").double(false).bold(false);
  b.line(bill.branchName).rule().align("left");
  b.bold(true).line(bill.orderNo).bold(false);
  b.line(bill.dateText);
  if (bill.tableText) b.line(bill.tableText);
  if (bill.customerName) b.line(`Tamu: ${bill.customerName}`);
  b.rule();
  for (const i of bill.items) {
    b.line(`${i.qty}x ${i.name}`);
    if (i.options?.length) b.line(`  Isi: ${i.options.join(", ")}`);
    if (i.notes) b.line(`  Catatan: ${i.notes}`);
    b.row("", rp(i.lineTotal));
  }
  b.rule();
  b.row("Subtotal", rp(bill.subtotal));
  if (bill.discountTotal) b.row("Diskon", `-${rp(bill.discountTotal)}`);
  if (bill.serviceCharge) b.row("Service", rp(bill.serviceCharge));
  b.row("PPN", rp(bill.tax));
  b.bold(true).row("TOTAL", rp(bill.total)).bold(false);
  b.rule().align("center").line(bill.footer || "Belum lunas - silakan bayar di kasir.").feed(2).cut();
  return b.build();
}
