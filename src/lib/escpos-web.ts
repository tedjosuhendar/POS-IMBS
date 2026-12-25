"use client";

/**
 * Pengiriman byte ESC/POS ke printer termal lewat WebUSB (Chrome/Edge, USB/OTG).
 * Tidak ada dependensi baru; bila browser tidak mendukung WebUSB, pemanggil kembali ke dialog cetak.
 */

type UsbLike = {
  requestDevice: (opts: { filters: { classCode?: number; vendorId?: number }[] }) => Promise<UsbDeviceLike>;
  getDevices: () => Promise<UsbDeviceLike[]>;
};
type UsbDeviceLike = {
  opened?: boolean;
  open: () => Promise<void>;
  close: () => Promise<void>;
  configuration?: { interfaces: { interfaceNumber: number; alternate: { endpoints: { direction: string; type: string; endpointNumber: number }[] }[] }[] } | null;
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
  const device = await api.requestDevice({ filters: [{ classCode: 7 }, { classCode: 255 }] });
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
  const iface = device.configuration?.interfaces[0];
  if (!iface) throw new Error("Printer tidak punya antarmuka USB");
  let endpointNumber: number | null = null;
  for (const alt of iface.alternate) {
    const ep = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
    if (ep) {
      endpointNumber = ep.endpointNumber;
      break;
    }
  }
  if (endpointNumber === null) throw new Error("Endpoint cetak tidak ditemukan");
  await device.claimInterface(iface.interfaceNumber);
  try {
    // Kirim bertahap 4 KB agar printer dengan buffer kecil tidak tersendat.
    for (let offset = 0; offset < data.length; offset += 4096) {
      await device.transferOut(endpointNumber, data.slice(offset, offset + 4096));
    }
  } finally {
    await device.releaseInterface(iface.interfaceNumber).catch(() => {});
  }
}

export function printerErrorMessage(e: unknown) {
  const msg = e instanceof Error ? e.message : "Gagal mencetak";
  if (/cancel|No device selected/i.test(msg)) return "Pemilihan printer dibatalkan";
  if (/user gesture/i.test(msg)) return "Klik tombol printer sekali lagi untuk memilih perangkat.";
  if (/not found|No device/i.test(msg)) return "Printer tidak ditemukan. Pastikan kabel USB terpasang.";
  if (/access|denied|security|permission|not allowed/i.test(msg)) return "Akses printer ditolak. Periksa izin USB di browser.";
  if (/busy|in use|claim/i.test(msg)) return "Printer sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.";
  return msg;
}
