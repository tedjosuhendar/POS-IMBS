import { Prisma } from "@prisma/client";
import { pickNo, roundRp } from "./money";
import { periodKey } from "./time";

type Tx = Prisma.TransactionClient;

export type JournalLineInput = { code: string; debit?: number; credit?: number; memo?: string };

/** True bila periode (WIB) sudah ditutup untuk semua cabang atau untuk cabang tersebut. */
export async function isPeriodClosed(tx: Tx | Prisma.DefaultPrismaClient, branchId: string, date: Date) {
  const period = periodKey(date);
  const closed = await tx.periodClosing.findFirst({ where: { period, scope: { in: ["ALL", branchId] } } });
  return !!closed;
}

export async function postJournal(
  tx: Tx,
  opts: {
    branchId: string;
    memo: string;
    lines: JournalLineInput[];
    date?: Date;
    type?: string;
    refType?: string;
    refId?: string;
    createdBy?: string | null;
    journalNo?: string;
  }
) {
  const lines = opts.lines.filter((l) => (l.debit || 0) !== 0 || (l.credit || 0) !== 0);
  if (lines.length === 0) return null;
  const totalDebit = roundRp(lines.reduce((s, l) => s + (l.debit || 0), 0));
  const totalCredit = roundRp(lines.reduce((s, l) => s + (l.credit || 0), 0));
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(`Jurnal tidak seimbang (Dr ${totalDebit} vs Cr ${totalCredit})`);
  }
  const date = opts.date || new Date();
  if (await isPeriodClosed(tx, opts.branchId, date)) {
    throw new Error(`Periode ${periodKey(date)} sudah ditutup; jurnal tidak bisa diposting atau diubah`);
  }
  const codes = [...new Set(lines.map((l) => l.code))];
  const accounts = await tx.account.findMany({ where: { code: { in: codes } } });
  const map = new Map(accounts.map((a) => [a.code, a.id]));
  for (const c of codes) {
    if (!map.has(c)) throw new Error(`Akun COA ${c} tidak ditemukan`);
  }
  return tx.journalEntry.create({
    data: {
      journalNo: opts.journalNo || pickNo("JV"),
      branchId: opts.branchId,
      date,
      type: opts.type || "AUTO",
      memo: opts.memo,
      refType: opts.refType,
      refId: opts.refId,
      createdBy: opts.createdBy,
      lines: {
        create: lines.map((l) => ({
          accountId: map.get(l.code)!,
          debit: roundRp(l.debit || 0),
          credit: roundRp(l.credit || 0),
          memo: l.memo,
        })),
      },
    },
    include: { lines: true },
  });
}

export const CASH_CODE = "1001";
export const BANK_CODE = "1002";
export const INVENTORY_CODE = "1010";
export const ACC_DEPR_CODE = "1210";
export const AP_CODE = "2001";
export const SALES_REVENUE_CODE = "4001";
export const B2B_REVENUE_CODE = "4002";
export const VAT_OUT_CODE = "2101";
export const COGS_CODE = "5001";
export const OPEX_CODE = "6101";
export const DEPR_EXPENSE_CODE = "6102";
