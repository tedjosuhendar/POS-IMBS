/**
 * Pembuat perintah ESC/POS murni untuk printer termal 58/80 mm (USB / Bluetooth).
 * Tidak menyentuh perangkat; dipakai oleh helper WebUSB di browser.
 */
const ESC = 0x1b;
const GS = 0x1d;

function ascii(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e\n]/g, "");
}

export class EscPosBuilder {
  private bytes: number[] = [];
  private width: number;

  constructor(width = 32) {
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

export function buildReceiptEscPos(r: EscReceipt) {
  const b = new EscPosBuilder(32);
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
  items: { name: string; qty: number; notes?: string | null; options?: string[] }[];
  notes?: string | null;
};

export function buildKitchenTicketEscPos(t: EscKitchenTicket) {
  const b = new EscPosBuilder(32);
  b.align("center").bold(true).double(true).line("TIKET DAPUR").double(false).bold(false);
  b.line(t.branchName).rule().align("left");
  b.bold(true).line(t.orderNo).bold(false);
  b.line(`${t.channelText}${t.tableName ? ` - ${t.tableName}` : ""}`);
  if (t.customerName) b.line(`Tamu: ${t.customerName}`);
  b.line(t.createdAtText).rule();
  for (const i of t.items) {
    b.bold(true).line(`${i.qty}x ${i.name}`).bold(false);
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
