import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { periodKey } from "@/lib/money";
import AccountingClient from "./AccountingClient";

export const dynamic = "force-dynamic";

export default async function AccountingPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "accounting")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const period = periodKey(now);

  const [accounts, lines, entries, monthOrders, monthReceipts] = await Promise.all([
    prisma.account.findMany({ orderBy: { code: "asc" } }),
    prisma.journalLine.findMany({ where: { entry: { branchId: branch.id } }, select: { accountId: true, debit: true, credit: true } }),
    prisma.journalEntry.findMany({
      where: { branchId: branch.id },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 25,
      include: { lines: { include: { account: { select: { code: true, name: true } } } } },
    }),
    prisma.order.findMany({ where: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: monthStart, lt: monthEnd } }, select: { createdAt: true, total: true, tax: true, subtotal: true, discountTotal: true } }),
    prisma.goodsReceipt.findMany({ where: { branchId: branch.id, receivedAt: { gte: monthStart, lt: monthEnd } }, select: { grNo: true, receivedAt: true, items: { select: { qty: true, unitCost: true } } } }),
  ]);

  const sums = new Map<string, { debit: number; credit: number }>();
  for (const l of lines) {
    const cur = sums.get(l.accountId) || { debit: 0, credit: 0 };
    cur.debit += l.debit;
    cur.credit += l.credit;
    sums.set(l.accountId, cur);
  }
  const coa = accounts.map((a) => {
    const s = sums.get(a.id) || { debit: 0, credit: 0 };
    const normalDebit = ["ASSET", "COGS", "EXPENSE"].includes(a.type);
    return { id: a.id, code: a.code, name: a.name, type: a.type, debit: s.debit, credit: s.credit, balance: normalDebit ? s.debit - s.credit : s.credit - s.debit };
  });
  const totalDebit = coa.reduce((s, a) => s + a.debit, 0);
  const totalCredit = coa.reduce((s, a) => s + a.credit, 0);

  const vatOut = monthOrders.reduce((s, o) => s + o.tax, 0);
  const dpp = monthOrders.reduce((s, o) => s + (o.subtotal - o.discountTotal), 0);
  const vatIn = monthReceipts.reduce((s, gr) => s + gr.items.reduce((x, i) => x + i.qty * i.unitCost, 0), 0) * 0.11;

  // Rekap PPN harian bulan ini untuk ekspor CSV CORETAX
  const vatByDay = new Map<string, { dpp: number; ppn: number }>();
  for (const o of monthOrders) {
    const key = o.createdAt.toISOString().slice(0, 10);
    const cur = vatByDay.get(key) || { dpp: 0, ppn: 0 };
    cur.dpp += o.subtotal - o.discountTotal;
    cur.ppn += o.tax;
    vatByDay.set(key, cur);
  }

  return (
    <AccountingClient
      branch={{ id: branch.id, name: branch.name }}
      period={period}
      coa={coa}
      totalDebit={totalDebit}
      totalCredit={totalCredit}
      entries={entries.map((e) => ({
        id: e.id,
        journalNo: e.journalNo,
        date: e.date.toISOString(),
        type: e.type,
        memo: e.memo,
        refType: e.refType,
        lines: e.lines.map((l) => ({ id: l.id, code: l.account.code, name: l.account.name, debit: l.debit, credit: l.credit })),
      }))}
      tax={{ vatOut, vatIn, dpp, vatByDay: [...vatByDay.entries()].sort((a, b) => a[0].localeCompare(b[0])) }}
    />
  );
}
