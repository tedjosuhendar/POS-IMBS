import { can } from "./access";
import { fail } from "./api";
import { getSession, safeEqual } from "./auth";

/** Rahasia cron bersama untuk endpoint tugas latar. Kosong = hanya peran pengaturan yang boleh memanggil. */
export function cronAuthorized(req: Request) {
  const secret = (process.env.CRON_SECRET || "").trim();
  const header = (req.headers.get("x-cron-secret") || "").trim();
  const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  return !!secret && (safeEqual(secret, header) || safeEqual(secret, auth));
}

export async function authorizeJob(req: Request) {
  if (cronAuthorized(req)) return { ok: true as const, via: "cron" as const };
  const user = await getSession();
  if (user && can(user.role, "settings")) return { ok: true as const, via: "session" as const };
  return { ok: false as const, error: fail("Tidak berwenang menjalankan tugas ini", 401) };
}
