// Pembatas laju sederhana di memori proses.
// shortcut: hanya per instance server; pakai Redis bila aplikasi dijalankan di banyak instance.
type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let ops = 0;

function sweep(now: number) {
  if (++ops % 500 !== 0) return;
  for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
}

/** Menambah hitungan untuk key. Mengembalikan false bila batas terlampaui. */
export function hit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  sweep(now);
  const cur = buckets.get(key);
  if (!cur || cur.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return limit >= 1;
  }
  cur.count += 1;
  return cur.count <= limit;
}

/** Melihat sisa kuota tanpa menambah hitungan. */
export function peek(key: string, limit: number): { ok: boolean; retryAfterSec: number } {
  const cur = buckets.get(key);
  if (!cur || cur.resetAt <= Date.now()) return { ok: true, retryAfterSec: 0 };
  return { ok: cur.count < limit, retryAfterSec: Math.max(1, Math.ceil((cur.resetAt - Date.now()) / 1000)) };
}

export function reset(key: string) {
  buckets.delete(key);
}

export function clientIp(req: Request) {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "local";
}
