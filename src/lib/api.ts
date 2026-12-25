import { NextResponse } from "next/server";
import { getSession, SessionUser } from "./auth";
import { ModuleKey, can } from "./access";
import { isBranchLocked } from "./branch";

export function ok<T>(data: T, init?: number) {
  return NextResponse.json(data as object, { status: init || 200 });
}

export function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** guard menerima satu modul atau daftar modul; akses diberikan bila peran punya salah satu modul. */
export async function guard(modules: ModuleKey | ModuleKey[]) {
  const user = await getSession();
  if (!user) return { user: null, error: fail("Sesi berakhir, silakan masuk lagi", 401) };
  const list = Array.isArray(modules) ? modules : [modules];
  if (!list.some((m) => can(user.role, m))) {
    return { user: null, error: fail("Peran Anda tidak punya akses ke modul ini", 403) };
  }
  return { user: user as SessionUser, error: null };
}

/** Kasir, dapur, dan gudang terikat ke cabangnya sendiri; peran lain boleh bekerja lintas cabang. */
export function canUseBranch(user: { role: string; branchId: string | null }, branchId: string) {
  if (isBranchLocked(user)) return !!user.branchId && user.branchId === branchId;
  return true;
}

export function assertBranch(user: { role: string; branchId: string | null }, branchId: string) {
  if (!canUseBranch(user, branchId)) throw new Error("Anda hanya bisa mengakses data cabang sendiri");
}

export function errorResponse(e: unknown) {
  // Kesalahan dengan status HTTP eksplisit (mis. persetujuan manajer 403/429) diteruskan apa adanya.
  const status = typeof e === "object" && e !== null && "status" in e ? Number((e as { status?: unknown }).status) : NaN;
  if (Number.isFinite(status) && status >= 400 && status <= 499) {
    return fail(e instanceof Error ? e.message : "Permintaan ditolak", status);
  }
  const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code?: unknown }).code) : "";
  if (code.startsWith("P")) {
    // Kesalahan Prisma (constraint, data hilang) tidak perlu membocorkan detail internal.
    console.error("[API][prisma]", e);
    return fail(code === "P2025" ? "Data tidak ditemukan" : "Data tidak valid atau sudah ada", 400);
  }
  const message = e instanceof Error ? e.message : "Terjadi kesalahan";
  console.error("[API]", e);
  return fail(message, 400);
}

export function num(v: unknown, fallback = 0) {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : fallback;
}

export function str(v: unknown) {
  return typeof v === "string" ? v.trim() : "";
}

/** Origin publik aplikasi dari request (menghormati header proxy), tanpa path. */
export function requestOrigin(req: Request): string {
  let fallback = "";
  try {
    fallback = new URL(req.url).origin;
  } catch {
    fallback = "";
  }
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  const protoHeader = (req.headers.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  const proto = protoHeader === "http" || protoHeader === "https" ? protoHeader : fallback.startsWith("https://") ? "https" : "http";
  if (!host) return fallback;
  try {
    const origin = new URL(`${proto}://${host}`).origin;
    return origin === "null" ? fallback : origin;
  } catch {
    return fallback;
  }
}
