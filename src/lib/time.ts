/** Zona waktu operasional outlet (WIB). Semua batas hari/bulan laporan memakai WIB. */
export const OUTLET_TZ = "Asia/Jakarta";
export const OUTLET_OFFSET = "+07:00";
const OFFSET_MS = 7 * 60 * 60 * 1000;

/** Tanggal kalender WIB dalam format YYYY-MM-DD. */
export function dateKey(d: Date) {
  const shifted = new Date(d.getTime() + OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Periode bulanan WIB dalam format YYYY-MM. */
export function periodKey(d: Date) {
  return dateKey(d).slice(0, 7);
}

/** Awal hari WIB (00:00 WIB) untuk tanggal YYYY-MM-DD. */
export function startOfDayWib(key: string) {
  return new Date(`${key}T00:00:00${OUTLET_OFFSET}`);
}

/** Rentang [awal, akhir) satu hari WIB. */
export function dayRangeWib(key: string) {
  const start = startOfDayWib(key);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/** Rentang [awal, akhir) satu bulan WIB dari period YYYY-MM. */
export function monthRangeWib(period: string) {
  const [y, m] = period.split("-").map(Number);
  const start = new Date(`${period}-01T00:00:00${OUTLET_OFFSET}`);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const end = new Date(`${nextY}-${String(nextM).padStart(2, "0")}-01T00:00:00${OUTLET_OFFSET}`);
  return { start, end };
}

/** Hari ini (awal hari WIB) sampai besok. */
export function todayRangeWib(now = new Date()) {
  return dayRangeWib(dateKey(now));
}

/** Jam WIB (0-23) untuk sebuah waktu. */
export function hourWib(d: Date) {
  return new Date(d.getTime() + OFFSET_MS).getUTCHours();
}

/** Hari dalam minggu WIB (0 = Minggu). */
export function weekdayWib(d: Date) {
  return new Date(d.getTime() + OFFSET_MS).getUTCDay();
}
