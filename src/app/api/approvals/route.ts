import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, fail, ok, str } from "@/lib/api";
import { getSession } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { APPROVAL_PURPOSES, issueApprovalToken, verifyPinApproval } from "@/lib/approval";

/**
 * Minta persetujuan manajer sekali pakai untuk aksi sensitif.
 * PIN diverifikasi dengan batas percobaan per pengguna/IP; token berlaku 5 menit dan hanya untuk satu aksi.
 */
export async function POST(req: Request) {
  const user = await getSession();
  if (!user) return fail("Sesi berakhir, silakan masuk lagi", 401);
  try {
    const body = await req.json();
    const pin = str(body.managerPin);
    const purpose = str(body.purpose).toUpperCase();
    const entityId = str(body.entityId) || null;
    if (!(APPROVAL_PURPOSES as readonly string[]).includes(purpose)) throw new Error("Tujuan persetujuan tidak dikenal");

    let branchId = str(body.branchId) || user.branchId || "";
    const orderPurposes = ["REFUND", "VOID", "ORDER_DISCOUNT"];
    if (entityId && orderPurposes.includes(purpose)) {
      const order = await prisma.order.findUnique({ where: { id: entityId }, select: { branchId: true } });
      if (!order) throw new Error("Pesanan tidak ditemukan");
      branchId = order.branchId;
    }
    if (!branchId) throw new Error("Cabang wajib dipilih");
    assertBranch(user, branchId);

    const approver = await verifyPinApproval(prisma, {
      pin,
      branchId,
      req,
      actorId: user.id,
      actorName: user.name,
      purpose,
      entityId,
    });
    const issued = await issueApprovalToken(prisma, { purpose, entityId, branchId, approver, requestedBy: user.id });
    await logAudit(prisma, {
      userId: user.id,
      userName: user.name,
      branchId,
      action: "APPROVAL_ISSUED",
      entity: "Approval",
      entityId: entityId || approver.id,
      detail: { purpose, approver: approver.name, approverRole: approver.role, expiresAt: issued.expiresAt.toISOString() },
    });
    return ok({
      approvalToken: issued.token,
      expiresAt: issued.expiresAt.toISOString(),
      approver: { name: approver.name, role: approver.role },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
