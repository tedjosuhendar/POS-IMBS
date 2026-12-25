import { randomBytes } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { safeEqual } from "./auth";
import { clientIp, hit, peek, reset } from "./rate-limit";
import { logAudit } from "./audit";

type Db = Prisma.TransactionClient | PrismaClient;

export type ManagerApprover = { id: string; name: string; email: string; role: string; branchId: string | null };

export const MANAGER_ROLES = ["SUPER_ADMIN", "ADMIN_POS"];

/** Tujuan persetujuan yang diizinkan. Endpoint sensitif memakai salah satu nilai ini. */
export const APPROVAL_PURPOSES = [
  "REFUND",
  "VOID",
  "ORDER_DISCOUNT",
  "PRICE_CHANGE",
  "STOCK_ADJUST",
  "SHIFT_HANDOVER",
] as const;
export type ApprovalPurpose = (typeof APPROVAL_PURPOSES)[number];

export class ApprovalError extends Error {
  status: number;
  constructor(message: string, status = 403) {
    super(message);
    this.name = "ApprovalError";
    this.status = status;
  }
}

const PIN_FAIL_LIMIT = 4; // percobaan salah ke-5 mengunci sementara
const PIN_FAIL_WINDOW_MS = 5 * 60_000;
const PIN_LOCK_MS = 15 * 60_000;
const APPROVAL_TTL_MS = 5 * 60_000;

/**
 * Mencari manajer aktif yang berwenang untuk cabang transaksi berdasarkan PIN 4 digit.
 * Super Admin berlaku untuk semua cabang; Admin POS hanya cabangnya sendiri (atau semua bila tanpa cabang).
 */
export async function findManagerByPin(db: Db, pin: string, branchId: string): Promise<ManagerApprover | null> {
  if (!/^\d{4}$/.test(pin)) return null;
  const managers = await db.user.findMany({
    where: { isActive: true, role: { in: MANAGER_ROLES } },
    select: { id: true, name: true, email: true, role: true, branchId: true, pin: true },
  });
  const match = managers.find((m) => {
    if (m.role !== "SUPER_ADMIN" && m.branchId && m.branchId !== branchId) return false;
    return safeEqual(m.pin, pin);
  });
  if (!match) return null;
  return { id: match.id, name: match.name, email: match.email, role: match.role, branchId: match.branchId };
}

function throttleKeys(actorId: string | null | undefined, req?: Request) {
  const keys = [`user:${actorId || "anon"}`];
  if (req) keys.push(`ip:${clientIp(req)}`);
  return keys;
}

function assertNotLocked(keys: string[]) {
  let retry = 0;
  for (const k of keys) {
    const p = peek(`lock:${k}`, 1);
    if (!p.ok) retry = Math.max(retry, p.retryAfterSec);
  }
  if (retry > 0) {
    throw new ApprovalError(`PIN manajer dikunci sementara karena terlalu banyak percobaan. Coba lagi dalam ${Math.max(1, Math.ceil(retry / 60))} menit.`, 429);
  }
}

/** Mencatat percobaan salah dan mengunci sementara setelah batas terlampaui. True bila akun/IP terkunci. */
function recordPinFailure(keys: string[]) {
  let locked = false;
  for (const k of keys) {
    if (!hit(`fail:${k}`, PIN_FAIL_LIMIT, PIN_FAIL_WINDOW_MS)) {
      hit(`lock:${k}`, 1, PIN_LOCK_MS);
      reset(`fail:${k}`);
      locked = true;
    }
  }
  return locked;
}

function clearPinFailure(keys: string[]) {
  for (const k of keys) reset(`fail:${k}`);
}

/** Verifikasi PIN manajer dengan pembatasan percobaan per pengguna dan per IP. */
export async function verifyPinApproval(
  db: Db,
  opts: { pin: string; branchId: string; req?: Request; actorId?: string | null; actorName?: string | null; purpose: string; entityId?: string | null }
): Promise<ManagerApprover> {
  if (!/^\d{4}$/.test(opts.pin)) throw new ApprovalError("PIN manajer wajib diisi (4 digit)", 400);
  const keys = throttleKeys(opts.actorId, opts.req);
  assertNotLocked(keys);
  const approver = await findManagerByPin(db, opts.pin, opts.branchId);
  if (!approver) {
    const locked = recordPinFailure(keys);
    await logAudit(db, {
      userId: opts.actorId,
      userName: opts.actorName,
      branchId: opts.branchId,
      action: "APPROVAL_FAILED",
      entity: "Approval",
      entityId: opts.entityId || null,
      detail: { purpose: opts.purpose, locked },
    });
    throw new ApprovalError(
      locked ? "PIN manajer salah; percobaan dikunci sementara selama 15 menit." : "PIN manajer tidak valid untuk cabang ini",
      locked ? 429 : 403
    );
  }
  clearPinFailure(keys);
  return approver;
}

/** Terbitkan token persetujuan sekali pakai (berlaku 5 menit). */
export async function issueApprovalToken(
  db: Db,
  opts: { purpose: string; entityId?: string | null; branchId: string; approver: ManagerApprover; requestedBy?: string | null; ttlMs?: number }
) {
  const token = randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + (opts.ttlMs ?? APPROVAL_TTL_MS));
  await db.approvalToken.create({
    data: {
      token,
      purpose: opts.purpose,
      entityId: opts.entityId || null,
      branchId: opts.branchId,
      approverId: opts.approver.id,
      approverName: opts.approver.name,
      approverEmail: opts.approver.email,
      approverRole: opts.approver.role,
      approverBranchId: opts.approver.branchId,
      requestedBy: opts.requestedBy || null,
      expiresAt,
    },
  });
  return { token, expiresAt };
}

/** Pakai token persetujuan sekali pakai di dalam transaksi aksi sensitif. */
export async function consumeApprovalToken(
  tx: Db,
  opts: { token: string; purpose: string; entityId?: string | null; branchId: string; usedBy?: string | null }
): Promise<ManagerApprover> {
  const row = await tx.approvalToken.findUnique({ where: { token: opts.token } });
  if (!row) throw new ApprovalError("Persetujuan manajer tidak valid atau sudah tidak berlaku", 403);
  if (row.usedAt) throw new ApprovalError("Persetujuan manajer ini sudah dipakai; minta PIN manajer lagi", 403);
  if (row.expiresAt.getTime() <= Date.now()) throw new ApprovalError("Persetujuan manajer sudah kedaluwarsa; minta PIN manajer lagi", 403);
  if (row.purpose !== opts.purpose) throw new ApprovalError("Persetujuan manajer ini untuk aksi yang berbeda", 403);
  if (row.branchId !== opts.branchId) throw new ApprovalError("Persetujuan manajer ini untuk cabang yang berbeda", 403);
  if (row.entityId && row.entityId !== (opts.entityId || null)) throw new ApprovalError("Persetujuan manajer ini untuk data yang berbeda", 403);
  await tx.approvalToken.update({ where: { id: row.id }, data: { usedAt: new Date(), usedBy: opts.usedBy || null } });
  return {
    id: row.approverId,
    name: row.approverName,
    email: row.approverEmail,
    role: row.approverRole,
    branchId: row.approverBranchId,
  };
}

/**
 * Ambil persetujuan manajer untuk aksi sensitif: utamakan token sekali pakai;
 * bila tidak ada token, verifikasi PIN langsung (dengan batas percobaan).
 */
export async function resolveManagerApproval(
  tx: Db,
  opts: {
    req?: Request;
    actor: { id: string; name: string };
    pin?: string;
    token?: string;
    purpose: ApprovalPurpose | string;
    entityId?: string | null;
    branchId: string;
  }
): Promise<ManagerApprover> {
  if (opts.token) {
    return consumeApprovalToken(tx, {
      token: opts.token,
      purpose: opts.purpose,
      entityId: opts.entityId,
      branchId: opts.branchId,
      usedBy: opts.actor.id,
    });
  }
  return verifyPinApproval(tx, {
    pin: opts.pin || "",
    branchId: opts.branchId,
    req: opts.req,
    actorId: opts.actor.id,
    actorName: opts.actor.name,
    purpose: opts.purpose,
    entityId: opts.entityId,
  });
}
