"use client";

import type { PaperWidth } from "./escpos";

/**
 * Pengiriman byte ESC/POS ke printer termal lewat WebUSB (Chrome/Edge, USB/OTG).
 * Tidak ada dependensi baru; bila browser tidak mendukung WebUSB, pemanggil kembali ke dialog cetak.
 */

const PAPER_WIDTH_KEY = "imbs_printer_paper_width";

/** Lebar kertas tersimpan di perangkat (default 32 kolom / 58 mm). */
export function savedPaperWidth(): PaperWidth {
  if (typeof window === "undefined") return 32;
  try {
    return window.localStorage.getItem(PAPER_WIDTH_KEY) === "48" ? 48 : 32;
  } catch {
    return 32;
  }
}

export function rememberPaperWidth(width: PaperWidth) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PAPER_WIDTH_KEY, String(width));
  } catch {
    /* abaikan bila penyimpanan lokal tidak tersedia */
  }
}

type UsbLike = {
  requestDevice: (opts: { filters: { classCode?: number; vendorId?: number }[] }) => Promise<UsbDeviceLike>;
  getDevices: () => Promise<UsbDeviceLike[]>;
};
type UsbInterfaceLike = {
  interfaceNumber: number;
  alternate: { endpoints: { direction: string; type: string; endpointNumber: number }[] }[];
};
type UsbDeviceLike = {
  opened?: boolean;
  open: () => Promise<void>;
  close: () => Promise<void>;
  configuration?: { interfaces: UsbInterfaceLike[] } | null;
  selectConfiguration: (n: number) => Promise<void>;
  claimInterface: (n: number) => Promise<void>;
  releaseInterface: (n: number) => Promise<void>;
  transferOut: (endpoint: number, data: Uint8Array) => Promise<{ status?: string }>;
  productName?: string;
};

function usb(): UsbLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as unknown as { usb?: UsbLike };
  return nav.usb || null;
}

let current: UsbDeviceLike | null = null;

export function printerSupported() {
  return !!usb();
}

/** Minta pengguna memilih printer USB (kelas printer 7 atau vendor-specific 255). */
export async function pairUsbPrinter(): Promise<string | null> {
  const api = usb();
  if (!api) throw new Error("Browser ini belum mendukung WebUSB. Pakai Chrome/Edge, atau cetak lewat dialog browser.");
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    throw new Error("WebUSB hanya berjalan di HTTPS atau localhost. Buka aplikasi lewat HTTPS.");
  }
  const device = await api.requestDevice({ filters: [{ classCode: 7 }, { classCode: 255 }] });
  if (current && current !== device && current.opened) await current.close().catch(() => {});
  current = device;
  return device.productName || "Printer USB";
}

export function hasUsbPrinter() {
  return !!current;
}

/** Kirim byte ESC/POS ke endpoint bulk OUT printer yang sudah dipasangkan. */
export async function sendEscPos(data: Uint8Array) {
  const device = current;
  if (!device) throw new Error("Belum ada printer terpasang");
  if (!device.opened) await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const interfaces = device.configuration?.interfaces || [];
  if (interfaces.length === 0) throw new Error("Printer tidak punya antarmuka USB");
  // Cari antarmuka mana pun yang punya endpoint bulk OUT (tidak selalu interface 0).
  let target: { iface: UsbInterfaceLike; endpointNumber: number } | null = null;
  for (const iface of interfaces) {
    for (const alt of iface.alternate) {
      const ep = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
      if (ep) {
        target = { iface, endpointNumber: ep.endpointNumber };
        break;
      }
    }
    if (target) break;
  }
  if (!target) throw new Error("Endpoint cetak tidak ditemukan");
  await device.claimInterface(target.iface.interfaceNumber);
  try {
    // Kirim bertahap 4 KB agar printer dengan buffer kecil tidak tersendat.
    for (let offset = 0; offset < data.length; offset += 4096) {
      const res = await device.transferOut(target.endpointNumber, data.slice(offset, offset + 4096));
      if (res?.status && res.status !== "ok") throw new Error(`Transfer USB gagal (${res.status})`);
    }
  } finally {
    await device.releaseInterface(target.iface.interfaceNumber).catch(() => {});
  }
}

export function printerErrorMessage(e: unknown) {
  const msg = e instanceof Error ? e.message : "Gagal mencetak";
  if (/cancel|No device selected/i.test(msg)) return "Pemilihan printer dibatalkan";
  if (/user gesture/i.test(msg)) return "Klik tombol printer sekali lagi untuk memilih perangkat.";
  if (/not found|No device/i.test(msg)) return "Printer tidak ditemukan. Pastikan kabel USB terpasang.";
  if (/access|denied|security|permission|not allowed/i.test(msg)) return "Akses printer ditolak. Periksa izin USB di browser.";
  if (/busy|in use|claim/i.test(msg)) return "Printer sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.";
  if (/stall|babble|Transfer USB gagal/i.test(msg)) return "Printer menolak data cetak. Matikan lalu nyalakan ulang printer, kemudian coba lagi.";
  return msg;
}
