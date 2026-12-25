import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { periodKey, roundRp, toNum } from "@/lib/money";
import { dateKey, monthRangeWib } from "@/lib/time";
import AccountingClient from "./AccountingClient";

export const dynamic = "force-dynamic";

export default async function AccountingPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "accounting")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const now = new Date();
  const period = periodKey(now);
  const { start: monthStart, end: monthEnd } = monthRangeWib(period);

  const [accounts, lines, entries, monthOrders, monthReceipts, closings, cashEntries] = await Promise.all([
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
    prisma.periodClosing.findMany({ where: { OR: [{ scope: "ALL" }, { scope: branch.id }] }, orderBy: [{ period: "desc" }, { closedAt: "desc" }], take: 12 }),
    prisma.journalEntry.findMany({
      where: { branchId: branch.id },
      include: { lines: { include: { account: { select: { code: true, type: true } } } } },
    }),
  ]);

  const sums = new Map<string, { debit: number; credit: number }>();
  for (const l of lines) {
    const cur = sums.get(l.accountId) || { debit: 0, credit: 0 };
    cur.debit += toNum(l.debit);
    cur.credit += toNum(l.credit);
    sums.set(l.accountId, cur);
  }
  const coa = accounts.map((a) => {
    const s = sums.get(a.id) || { debit: 0, credit: 0 };
    const normalDebit = ["ASSET", "COGS", "EXPENSE"].includes(a.type);
    return { id: a.id, code: a.code, name: a.name, type: a.type, debit: s.debit, credit: s.credit, balance: normalDebit ? s.debit - s.credit : s.credit - s.debit };
  });
  const totalDebit = coa.reduce((s, a) => s + a.debit, 0);
  const totalCredit = coa.reduce((s, a) => s + a.credit, 0);

  // Laporan neraca & laba rugi (all-time, per cabang)
  const byType = (type: string) => coa.filter((a) => a.type === type);
  const sumBal = (type: string) => roundRp(byType(type).reduce((s, a) => s + a.balance, 0));
  const revenue = sumBal("REVENUE");
  const cogs = sumBal("COGS");
  const expense = sumBal("EXPENSE");
  const profit = roundRp(revenue - cogs - expense);
  const assets = sumBal("ASSET");
  const liabilities = sumBal("LIABILITY");
  const equityBook = sumBal("EQUITY");
  const balanceSheet = {
    assets,
    liabilities,
    equity: roundRp(equityBook + profit),
    profit,
    revenue,
    cogs,
    expense,
    balanced: Math.abs(assets - (liabilities + equityBook + profit)) < 1,
    assetRows: byType("ASSET").filter((a) => a.balance !== 0).map((a) => ({ code: a.code, name: a.name, balance: a.balance })),
    liabilityRows: byType("LIABILITY").filter((a) => a.balance !== 0).map((a) => ({ code: a.code, name: a.name, balance: a.balance })),
  };

  // Arus kas sederhana dari mutasi akun kas & bank
  let operating = 0;
  let investing = 0;
  let other = 0;
  for (const e of cashEntries) {
    const delta = e.lines.filter((l) => l.account.code === "1001" || l.account.code === "1002").reduce((s, l) => s + toNum(l.debit) - toNum(l.credit), 0);
    if (Math.abs(delta) < 0.01) continue;
    if (e.refType === "ASSET" || e.type === "DEPRECIATION" || e.memo.toLowerCase().includes("aset")) investing += delta;
    else if (e.type === "MANUAL") other += delta;
    else operating += delta;
  }
  const cashFlow = { operating: roundRp(operating), investing: roundRp(investing), other: roundRp(other), net: roundRp(operating + investing + other) };

  const vatOut = monthOrders.reduce((s, o) => s + toNum(o.tax), 0);
  const dpp = monthOrders.reduce((s, o) => s + (toNum(o.subtotal) - toNum(o.discountTotal)), 0);
  const vatIn = monthReceipts.reduce((s, gr) => s + gr.items.reduce((x, i) => x + i.qty * toNum(i.unitCost), 0), 0) * 0.11;

  // Rekap PPN harian bulan ini (batas hari WIB) untuk ekspor CSV CORETAX
  const vatByDay = new Map<string, { dpp: number; ppn: number }>();
  for (const o of monthOrders) {
    const key = dateKey(o.createdAt);
    const cur = vatByDay.get(key) || { dpp: 0, ppn: 0 };
    cur.dpp += toNum(o.subtotal) - toNum(o.discountTotal);
    cur.ppn += toNum(o.tax);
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
        lines: e.lines.map((l) => ({ id: l.id, code: l.account.code, name: l.account.name, debit: toNum(l.debit), credit: toNum(l.credit) })),
      }))}
      tax={{ vatOut, vatIn, dpp, vatByDay: [...vatByDay.entries()].sort((a, b) => a[0].localeCompare(b[0])) }}
      balanceSheet={balanceSheet}
      cashFlow={cashFlow}
      closings={closings.map((c) => ({ id: c.id, period: c.period, scope: c.scope === "ALL" ? "Semua cabang" : c.scope === branch.id ? branch.name : "Cabang lain", closedAt: c.closedAt.toISOString(), notes: c.notes }))}
    />
  );
}
