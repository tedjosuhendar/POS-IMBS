import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

type AuditDb = Prisma.TransactionClient | typeof prisma;

/** Mencatat jejak audit aksi sensitif. Tidak menggagalkan aksi utama bila pencatatan gagal. */
export async function logAudit(
  db: AuditDb,
  opts: {
    userId?: string | null;
    userName?: string | null;
    branchId?: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    detail?: string | Record<string, unknown> | null;
  }
) {
  try {
    await db.auditLog.create({
      data: {
        userId: opts.userId || null,
        userName: opts.userName || null,
        branchId: opts.branchId || null,
        action: opts.action,
        entity: opts.entity,
        entityId: opts.entityId || null,
        detail: opts.detail == null ? null : typeof opts.detail === "string" ? opts.detail : JSON.stringify(opts.detail),
      },
    });
  } catch (e) {
    console.error("[audit] gagal mencatat:", e instanceof Error ? e.message : e);
  }
}
