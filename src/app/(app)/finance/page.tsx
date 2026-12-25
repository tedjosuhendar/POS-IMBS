import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch, getBranches } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { periodKey, toNum } from "@/lib/money";
import FinanceClient from "./FinanceClient";

export const dynamic = "force-dynamic";

export default async function FinancePage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "finance")) redirect("/dashboard");
  const [branch, branches] = await Promise.all([getActiveBranch(user), getBranches()]);

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const period = periodKey(now);

  const [transactions, budgets, accounts, monthLines, allLines] = await Promise.all([
    prisma.cashTransaction.findMany({ where: { branchId: branch.id }, orderBy: { createdAt: "desc" }, take: 15 }),
    prisma.budget.findMany({ include: { branch: { select: { name: true } } }, orderBy: [{ period: "desc" }, { createdAt: "desc" }] }),
    prisma.account.findMany(),
    prisma.journalLine.findMany({ where: { entry: { branchId: branch.id, date: { gte: monthStart, lt: monthEnd } } }, select: { accountId: true, debit: true, credit: true } }),
    prisma.journalLine.findMany({ where: { entry: { branchId: branch.id } }, select: { accountId: true, debit: true, credit: true } }),
  ]);

  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const sumBy = (lines: { accountId: string; debit: unknown; credit: unknown }[], type: string) => {
    let total = 0;
    for (const l of lines) {
      const a = accMap.get(l.accountId);
      if (!a || a.type !== type) continue;
      total += a.type === "REVENUE" ? toNum(l.credit) - toNum(l.debit) : toNum(l.debit) - toNum(l.credit);
    }
    return total;
  };
  const revenue = sumBy(monthLines, "REVENUE");
  const cogs = sumBy(monthLines, "COGS");
  const expense = sumBy(monthLines, "EXPENSE");

  const cashAccountIds = accounts.filter((a) => a.isCash).map((a) => a.id);
  let cashBankBalance = 0;
  for (const l of allLines) {
    if (cashAccountIds.includes(l.accountId)) cashBankBalance += toNum(l.debit) - toNum(l.credit);
  }

  return (
    <FinanceClient
      branch={{ id: branch.id, name: branch.name }}
      branches={branches.map((b) => ({ id: b.id, name: b.name }))}
      period={period}
      cashBankBalance={cashBankBalance}
      pl={{ revenue, cogs, expense, grossProfit: revenue - cogs, netProfit: revenue - cogs - expense }}
      transactions={transactions.map((t) => ({ id: t.id, trxNo: t.trxNo, type: t.type, category: t.category, amount: toNum(t.amount), method: t.method, note: t.note, createdAt: t.createdAt.toISOString() }))}
      budgets={budgets.map((b) => ({ id: b.id, code: b.code, name: b.name, period: b.period, branchName: b.branch?.name || "Kantor pusat", costCenter: b.costCenter, amount: toNum(b.amount), usedAmount: toNum(b.usedAmount) }))}
    />
  );
}
