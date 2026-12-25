import { prisma } from "@/lib/prisma";
import { assertBranch, errorResponse, guard, num, ok, str } from "@/lib/api";
import { postJournal, CASH_CODE, OPEX_CODE } from "@/lib/accounting";
import { pickNo, roundRp } from "@/lib/money";
import { logAudit } from "@/lib/audit";
import { buildShiftReport } from "@/lib/shift-report";

async function journalDifference(branchId: string, shiftId: string, difference: number, userId: string | null, tx?: Parameters<typeof postJournal>[0]) {
  if (Math.abs(difference) < 1) return;
  const db = tx || prisma;
  await postJournal(db, {
    branchId,
    memo: `Selisih setoran shift ${shiftId.slice(-6).toUpperCase()}`,
    refType: "SHIFT",
    refId: shiftId,
    createdBy: userId,
    lines:
      difference < 0
        ? [{ code: OPEX_CODE, debit: Math.abs(difference) }, { code: CASH_CODE, credit: Math.abs(difference) }]
        : [{ code: CASH_CODE, debit: difference }, { code: "4003", credit: difference }],
  });
}

export async function POST(req: Request) {
  const { user, error } = await guard("pos");
  if (error) return error;
  try {
    const body = await req.json();
    const action = str(body.action);
    const branchId = str(body.branchId) || user.branchId || "";
    if (!branchId) throw new Error("Cabang wajib dipilih");
    assertBranch(user, branchId);
    const terminal = str(body.terminal) || null;

    if (action === "open") {
      const openingCash = roundRp(num(body.openingCash));
      if (openingCash < 0) throw new Error("Kas awal tidak boleh negatif");
      const existing = await prisma.shift.findFirst({ where: { branchId, userId: user.id, status: "OPEN" } });
      if (existing) throw new Error("Shift Anda di cabang ini masih terbuka");
      const shift = await prisma.shift.create({
        data: { branchId, userId: user.id, openingCash, status: "OPEN", terminal, notes: str(body.notes) || null },
      });
      await logAudit(prisma, { userId: user.id, userName: user.name, branchId, action: "SHIFT_OPEN", entity: "Shift", entityId: shift.id, detail: { openingCash, terminal } });
      return ok({ shift });
    }

    if (action === "close") {
      const shift = await prisma.shift.findFirst({
        where: { branchId, userId: user.id, status: "OPEN" },
        orderBy: { openedAt: "desc" },
      });
      if (!shift) throw new Error("Tidak ada shift terbuka untuk Anda");

      const report = await buildShiftReport({ branchId, shiftId: shift.id });
      const closingCash = roundRp(num(body.closingCash));
      if (closingCash < 0) throw new Error("Kas dihitung tidak boleh negatif");
      const difference = roundRp(closingCash - report.expectedCash);

      const result = await prisma.$transaction(async (tx) => {
        const closed = await tx.shift.update({
          where: { id: shift.id },
          data: {
            status: "CLOSED",
            closedAt: new Date(),
            closingCash,
            expectedCash: report.expectedCash,
            difference,
            terminal: terminal || shift.terminal,
            notes: str(body.notes) || shift.notes,
          },
        });
        await journalDifference(branchId, shift.id, difference, user.id, tx);
        return closed;
      });

      const summary = {
        orders: report.paidOrders,
        cashSales: report.cashSales,
        cashRefunds: report.cashRefunds,
        cashIn: report.cashIn,
        cashOut: report.cashOut,
        openingCash: report.openingCash,
        expectedCash: report.expectedCash,
        closingCash,
        difference,
        voids: report.voids,
        refundsTotal: report.refundsTotal,
      };
      const fullReport = await buildShiftReport({ branchId, shiftId: shift.id });
      await logAudit(prisma, {
        userId: user.id,
        userName: user.name,
        branchId,
        action: "SHIFT_CLOSE",
        entity: "Shift",
        entityId: result.id,
        detail: { ...summary, terminal: result.terminal },
      });
      return ok({ shift: result, summary, report: fullReport });
    }

    if (action === "handover") {
      const targetUserId = str(body.targetUserId);
      if (!targetUserId) throw new Error("Pilih kasir tujuan serah terima");
      if (targetUserId === user.id) throw new Error("Kasir tujuan harus berbeda dari Anda");
      const target = await prisma.user.findUnique({ where: { id: targetUserId } });
      if (!target || !target.isActive) throw new Error("Kasir tujuan tidak ditemukan atau nonaktif");
      if (!["KASIR", "ADMIN_POS", "SUPER_ADMIN"].includes(target.role)) throw new Error("Serah terima hanya ke kasir atau manajer");
      if (target.branchId && target.branchId !== branchId) throw new Error("Kasir tujuan terikat ke cabang lain");

      const shift = await prisma.shift.findFirst({ where: { branchId, userId: user.id, status: "OPEN" }, orderBy: { openedAt: "desc" } });
      if (!shift) throw new Error("Tidak ada shift terbuka untuk Anda");
      const targetOpen = await prisma.shift.findFirst({ where: { branchId, userId: target.id, status: "OPEN" } });
      if (targetOpen) throw new Error(`${target.name} masih punya shift terbuka di cabang ini`);

      const report = await buildShiftReport({ branchId, shiftId: shift.id });
      const defaultClosing = report.expectedCash;
      const closingCash = body.closingCash === undefined || body.closingCash === "" ? defaultClosing : roundRp(num(body.closingCash));
      if (closingCash < 0) throw new Error("Kas dihitung tidak boleh negatif");
      const difference = roundRp(closingCash - report.expectedCash);

      const result = await prisma.$transaction(async (tx) => {
        const closed = await tx.shift.update({
          where: { id: shift.id },
          data: {
            status: "CLOSED",
            closedAt: new Date(),
            closingCash,
            expectedCash: report.expectedCash,
            difference,
            notes: str(body.notes) || shift.notes,
          },
        });
        await journalDifference(branchId, shift.id, difference, user.id, tx);
        const next = await tx.shift.create({
          data: {
            branchId,
            userId: target.id,
            openingCash: closingCash,
            status: "OPEN",
            terminal: terminal || shift.terminal,
            handoverFromId: shift.id,
            notes: `Serah terima dari ${user.name}`,
          },
        });
        return { closed, next };
      });

      await logAudit(prisma, {
        userId: user.id,
        userName: user.name,
        branchId,
        action: "SHIFT_HANDOVER",
        entity: "Shift",
        entityId: result.closed.id,
        detail: { from: user.name, to: target.name, closingCash, expectedCash: report.expectedCash, difference, nextShiftId: result.next.id },
      });
      const fullReport = await buildShiftReport({ branchId, shiftId: shift.id });
      return ok({ shift: result.closed, next: result.next, summary: { orders: report.paidOrders, cashSales: report.cashSales, expectedCash: report.expectedCash, difference }, report: fullReport });
    }

    if (action === "cash-move" || action === "deposit") {
      const shift = await prisma.shift.findFirst({ where: { branchId, userId: user.id, status: "OPEN" }, orderBy: { openedAt: "desc" } });
      if (!shift) throw new Error("Tidak ada shift terbuka untuk Anda");
      const kind = action === "deposit" ? "OUT" : str(body.kind).toUpperCase() === "IN" ? "IN" : "OUT";
      const amount = roundRp(num(body.amount));
      if (amount <= 0) throw new Error("Jumlah kas harus lebih dari 0");
      const category = action === "deposit" ? "SETORAN_SHIFT" : str(body.category) || (kind === "IN" ? "PETTY_CASH_IN" : "PETTY_CASH_OUT");
      const note = str(body.note) || (kind === "IN" ? "Kas masuk tambahan laci" : action === "deposit" ? "Setoran kas shift" : "Kas keluar kecil");

      const transaction = await prisma.$transaction(async (tx) => {
        const created = await tx.cashTransaction.create({
          data: {
            trxNo: pickNo("CSH"),
            branchId,
            type: kind === "IN" ? "INTERCASH_IN" : "INTERCASH_OUT",
            category,
            amount,
            method: "CASH",
            refType: "SHIFT",
            refId: shift.id,
            note,
            createdBy: user.id,
          },
        });
        await postJournal(tx, {
          branchId,
          memo: `Kas ${kind === "IN" ? "masuk" : "keluar"} shift ${shift.id.slice(-6).toUpperCase()} (${category})`,
          refType: "SHIFT_CASH",
          refId: created.id,
          createdBy: user.id,
          lines:
            kind === "IN"
              ? [{ code: CASH_CODE, debit: amount }, { code: "4003", credit: amount }]
              : [{ code: OPEX_CODE, debit: amount }, { code: CASH_CODE, credit: amount }],
        });
        return created;
      });
      await logAudit(prisma, {
        userId: user.id,
        userName: user.name,
        branchId,
        action: "SHIFT_CASH",
        entity: "Shift",
        entityId: shift.id,
        detail: { kind, category, amount, note, trxNo: transaction.trxNo },
      });
      return ok({ transaction });
    }

    throw new Error("Aksi shift tidak dikenal");
  } catch (e) {
    return errorResponse(e);
  }
}
