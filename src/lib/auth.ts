import { cookies } from "next/headers";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { cache } from "react";
import { prisma } from "./prisma";

const COOKIE = "imbs_session";
const BRANCH_COOKIE = "imbs_branch";
const DEV_SECRET = "imbs-pos-dev-secret-change-in-production";

function secret() {
  const value = process.env.AUTH_SECRET;
  if (value && value.length >= 16) return value;
  if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET wajib diisi (minimal 16 karakter) di produksi");
  return DEV_SECRET;
}

/** Perbandingan string waktu-konstan untuk rahasia (PIN, tanda tangan). */
export function safeEqual(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function sign(value: string) {
  return createHmac("sha256", secret()).update(value).digest("hex");
}

export function createSessionToken(userId: string) {
  const payload = `${userId}.${Date.now() + 1000 * 60 * 60 * 24 * 7}`;
  return `${payload}.${sign(payload)}`;
}

function verifyToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (!safeEqual(sign(`${userId}.${exp}`), sig)) return null;
  if (Number(exp) < Date.now()) return null;
  return userId;
}

export const SESSION_COOKIE = COOKIE;
export const BRANCH_COOKIE_NAME = BRANCH_COOKIE;

export const getSession = cache(async () => {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  const userId = verifyToken(token);
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { branch: true },
  });
  if (!user || !user.isActive) return null;
  return user;
});

export async function requireSession() {
  const user = await getSession();
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}

export type SessionUser = NonNullable<Awaited<ReturnType<typeof getSession>>>;

/** Token rahasia untuk pelacakan pesanan publik (QR/kiosk) tanpa login. */
export function publicOrderToken(orderId: string) {
  return createHmac("sha256", secret()).update(`public-order:${orderId}`).digest("hex");
}

export function verifyPublicOrderToken(orderId: string, token: string) {
  if (!orderId || !token) return false;
  return safeEqual(publicOrderToken(orderId), token);
}
