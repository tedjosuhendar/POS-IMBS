import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch, getBranches } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { periodKey, toNum } from "@/lib/money";
import FinanceClient from "./FinanceClient";
import { Badge, Card, SectionTitle } from "@/components/ui";
import { publicGatewayInfo } from "@/lib/midtrans";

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

  const [transactions, budgets, accounts, monthLines, allLines, gwPayments, gwSummary] = await Promise.all([
    prisma.cashTransaction.findMany({ where: { branchId: branch.id }, orderBy: { createdAt: "desc" }, take: 15 }),
    prisma.budget.findMany({ include: { branch: { select: { name: true } } }, orderBy: [{ period: "desc" }, { createdAt: "desc" }] }),
    prisma.account.findMany(),
    prisma.journalLine.findMany({ where: { entry: { branchId: branch.id, date: { gte: monthStart, lt: monthEnd } } }, select: { accountId: true, debit: true, credit: true } }),
    prisma.journalLine.findMany({ where: { entry: { branchId: branch.id } }, select: { accountId: true, debit: true, credit: true } }),
    prisma.payment.findMany({
      where: { order: { branchId: branch.id }, provider: "MIDTRANS" },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { order: { select: { orderNo: true } } },
    }),
    prisma.payment.groupBy({ by: ["reconcileStatus"], where: { order: { branchId: branch.id }, provider: "MIDTRANS" }, _count: { _all: true } }),
  ]);
  const reconCounts: Record<string, number> = {};
  for (const g of gwSummary) reconCounts[g.reconcileStatus || "UNRECONCILED"] = g._count._all;
  const gatewayInfo = publicGatewayInfo();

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
    <div className="space-y-4">
      <Card>
        <SectionTitle
          aside={
            <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <Badge tone={gatewayInfo.enabled ? "mint" : "neutral"}>{gatewayInfo.enabled ? `Gateway ${gatewayInfo.mode}` : "Gateway simulasi"}</Badge>
              {(reconCounts.MISMATCH || 0) > 0 && <Badge tone="coral">{reconCounts.MISMATCH} selisih</Badge>}
              {(reconCounts.PENDING || 0) > 0 && <Badge tone="sun">{reconCounts.PENDING} menunggu</Badge>}
            </span>
          }
        >
          Rekonsiliasi pembayaran Midtrans
        </SectionTitle>
        {(reconCounts.MISMATCH || 0) > 0 && (
          <p className="mb-3 rounded-2xl bg-[#fbeceb] px-3.5 py-2.5 text-xs font-medium text-coral">Ada transaksi dengan nominal berbeda dari tagihan lokal. Periksa catatan di bawah dan lakukan refund manual bila perlu.</p>
        )}
        {gwPayments.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-violet/15 px-4 py-6 text-center text-xs text-ink/45">Belum ada transaksi gateway di cabang ini.</p>
        ) : (
          <div className="thin-scroll -mx-2 overflow-x-auto px-2">
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Metode</th>
                  <th className="text-right">Nominal</th>
                  <th>Status bayar</th>
                  <th>Rekonsiliasi</th>
                </tr>
              </thead>
              <tbody>
                {gwPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="font-semibold">{p.order.orderNo}</td>
                    <td>{p.method}</td>
                    <td className="num text-right">{toNum(p.amount).toLocaleString("id-ID")}</td>
                    <td><Badge tone={p.status === "SETTLED" ? "mint" : p.status === "PENDING" ? "sun" : p.status === "OVERPAID" || p.status === "FAILED" ? "coral" : "neutral"}>{p.status}</Badge></td>
                    <td>
                      <Badge tone={p.reconcileStatus === "MATCHED" ? "mint" : p.reconcileStatus === "MISMATCH" || p.reconcileStatus === "OVERPAID" ? "coral" : p.reconcileStatus ? "sun" : "neutral"}>
                        {p.reconcileStatus || "BELUM DICEK"}
                      </Badge>
                      {p.reconcileNote && <p className="mt-0.5 text-[10px] text-coral">{p.reconcileNote}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <FinanceClient
      branch={{ id: branch.id, name: branch.name }}
      branches={branches.map((b) => ({ id: b.id, name: b.name }))}
      period={period}
      cashBankBalance={cashBankBalance}
      pl={{ revenue, cogs, expense, grossProfit: revenue - cogs, netProfit: revenue - cogs - expense }}
      transactions={transactions.map((t) => ({ id: t.id, trxNo: t.trxNo, type: t.type, category: t.category, amount: toNum(t.amount), method: t.method, note: t.note, createdAt: t.createdAt.toISOString() }))}
      budgets={budgets.map((b) => ({ id: b.id, code: b.code, name: b.name, period: b.period, branchName: b.branch?.name || "Kantor pusat", costCenter: b.costCenter, amount: toNum(b.amount), usedAmount: toNum(b.usedAmount) }))}
    />
    </div>
  );
}
