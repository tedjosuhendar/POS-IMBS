"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, CheckCircle, PiggyBank, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, formatDate } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

type TrxRow = { id: string; trxNo: string; type: string; category: string; amount: number; method: string; note: string | null; createdAt: string };
type BudgetRow = { id: string; code: string; name: string; period: string; branchName: string; costCenter: string; amount: number; usedAmount: number };

export default function FinanceClient({
  branch,
  branches,
  period,
  cashBankBalance,
  pl,
  transactions,
  budgets,
}: {
  branch: { id: string; name: string };
  branches: { id: string; name: string }[];
  period: string;
  cashBankBalance: number;
  pl: { revenue: number; cogs: number; expense: number; grossProfit: number; netProfit: number };
  transactions: TrxRow[];
  budgets: BudgetRow[];
}) {
  const router = useRouter();
  const [type, setType] = useState<"RECEIVE" | "PAYMENT">("PAYMENT");
  const [category, setCategory] = useState("Operasional");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("TRANSFER");
  const [note, setNote] = useState("");
  const [bName, setBName] = useState("");
  const [bPeriod, setBPeriod] = useState(period);
  const [bBranch, setBBranch] = useState(branch.id);
  const [bCostCenter, setBCostCenter] = useState("OPERASIONAL");
  const [bAmount, setBAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4200);
  }

  async function submitCash() {
    if (!(Number(amount) > 0)) return notify("err", "Jumlah harus lebih dari 0");
    setBusy("cash");
    const res = await fetch("/api/finance/cash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId: branch.id, type, category, amount: Number(amount), method, note }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menyimpan transaksi");
    notify("ok", `${type === "RECEIVE" ? "Penerimaan" : "Pembayaran"} ${data.transaction.trxNo} tercatat dan dijurnal otomatis`);
    setAmount("");
    setNote("");
    router.refresh();
  }

  async function submitBudget() {
    if (!bName.trim() || !(Number(bAmount) > 0)) return notify("err", "Nama dan jumlah anggaran wajib diisi");
    setBusy("budget");
    const res = await fetch("/api/finance/budgets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: bName, period: bPeriod, branchId: bBranch || null, costCenter: bCostCenter, amount: Number(bAmount) }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal membuat anggaran");
    notify("ok", `Anggaran ${data.budget.code} dibuat`);
    setBName("");
    setBAmount("");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Keuangan & Anggaran" description={`Kas, bank, laba rugi bulan berjalan, dan anggaran untuk ${branch.name}.`} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <p className="text-xs font-semibold text-ink/50">Kas & bank (semua akun kas)</p>
          <p className="display num mt-2 text-4xl font-semibold text-violet">{formatIDR(cashBankBalance)}</p>
          <p className="mt-2 text-[11px] text-ink/45">Saldo berjalan dari jurnal cabang {branch.name}.</p>
        </Card>
        <Card className="lg:col-span-8" delay={1}>
          <div className="mb-4 flex items-center justify-between">
            <p className="text-xs font-semibold text-ink/50">Laba rugi {period}</p>
            <Badge tone={pl.netProfit >= 0 ? "mint" : "coral"}>{pl.netProfit >= 0 ? "Laba" : "Rugi"} {formatIDR(pl.netProfit, true)}</Badge>
          </div>
          <div className="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4">
            <div>
              <p className="text-[11px] text-ink/45">Pendapatan</p>
              <p className="num mt-0.5 text-sm font-semibold">{formatIDR(pl.revenue)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink/45">HPP bahan</p>
              <p className="num mt-0.5 text-sm font-semibold">{formatIDR(pl.cogs)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink/45">Laba kotor</p>
              <p className="num mt-0.5 text-sm font-semibold text-violet">{formatIDR(pl.grossProfit)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink/45">Beban operasional</p>
              <p className="num mt-0.5 text-sm font-semibold">{formatIDR(pl.expense)}</p>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-4" delay={1}>
          <SectionTitle>Catat kas masuk / keluar</SectionTitle>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setType("RECEIVE")} className={`flex items-center justify-center gap-1.5 rounded-2xl border px-3 py-2.5 text-xs font-semibold transition-colors ${type === "RECEIVE" ? "border-violet bg-violet text-white" : "border-violet/12 text-ink/60"}`}>
                <ArrowDownLeft size={14} weight="light" /> Kas masuk
              </button>
              <button onClick={() => setType("PAYMENT")} className={`flex items-center justify-center gap-1.5 rounded-2xl border px-3 py-2.5 text-xs font-semibold transition-colors ${type === "PAYMENT" ? "border-violet bg-violet text-white" : "border-violet/12 text-ink/60"}`}>
                <ArrowUpRight size={14} weight="light" /> Kas keluar
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Kategori</span>
                <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                  {(type === "RECEIVE" ? ["Pendapatan lain", "Setoran modal", "Piutang", "Lain-lain"] : ["Operasional", "Utilitas", "Gaji", "Sewa", "Pemasaran", "Lain-lain"]).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="field-label">Metode</span>
                <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="TRANSFER">Bank</option>
                  <option value="CASH">Kas tunai</option>
                </select>
              </label>
            </div>
            <label className="block">
              <span className="field-label">Jumlah (Rp)</span>
              <input type="number" min={0} className="input num" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
            </label>
            <label className="block">
              <span className="field-label">Catatan</span>
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: tagihan listrik" />
            </label>
            <button onClick={submitCash} disabled={busy === "cash"} className="btn btn-sun w-full">
              {busy === "cash" ? "Menyimpan…" : "Simpan & jurnal otomatis"}
            </button>
          </div>
        </Card>

        <Card className="xl:col-span-8" delay={2} coreClassName="p-5">
          <SectionTitle>Transaksi kas terbaru</SectionTitle>
          {transactions.length === 0 ? (
            <EmptyState title="Belum ada transaksi kas" />
          ) : (
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Nomor</th>
                    <th>Waktu</th>
                    <th>Jenis</th>
                    <th>Kategori</th>
                    <th>Metode</th>
                    <th className="text-right">Jumlah</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((t) => (
                    <tr key={t.id}>
                      <td className="font-semibold">{t.trxNo}</td>
                      <td className="num whitespace-nowrap text-ink/50">{formatDate(t.createdAt, true)}</td>
                      <td>{t.type === "RECEIVE" ? <Badge tone="mint">Masuk</Badge> : <Badge tone="coral">Keluar</Badge>}</td>
                      <td className="text-ink/65">{t.category}{t.note ? ` · ${t.note}` : ""}</td>
                      <td className="text-ink/50">{t.method === "CASH" ? "Tunai" : "Bank"}</td>
                      <td className={`num text-right font-semibold ${t.type === "RECEIVE" ? "text-mint" : "text-coral"}`}>{t.type === "RECEIVE" ? "+" : "−"}{formatIDR(t.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-4" delay={1}>
          <SectionTitle>Budget plan</SectionTitle>
          <div className="space-y-3">
            <label className="block">
              <span className="field-label">Nama anggaran</span>
              <input className="input" value={bName} onChange={(e) => setBName(e.target.value)} placeholder="Contoh: Anggaran Promo Kuartal" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Periode</span>
                <input type="month" className="input" value={bPeriod} onChange={(e) => setBPeriod(e.target.value)} />
              </label>
              <label>
                <span className="field-label">Pemilik anggaran</span>
                <select className="select" value={bBranch} onChange={(e) => setBBranch(e.target.value)}>
                  <option value="">Kantor pusat</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Cost center</span>
                <select className="select" value={bCostCenter} onChange={(e) => setBCostCenter(e.target.value)}>
                  {["OPERASIONAL", "DAPUR", "PRODUKSI", "PEMASARAN", "SDM"].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="field-label">Jumlah (Rp)</span>
                <input type="number" min={0} className="input num" value={bAmount} onChange={(e) => setBAmount(e.target.value)} placeholder="0" />
              </label>
            </div>
            <button onClick={submitBudget} disabled={busy === "budget"} className="btn btn-soft w-full">
              <PiggyBank size={16} weight="light" /> {busy === "budget" ? "Menyimpan…" : "Buat anggaran"}
            </button>
          </div>
        </Card>

        <Card className="xl:col-span-8" delay={2}>
          <SectionTitle aside={<span className="text-[11px] text-ink/40">Sisa anggaran terpotong otomatis saat PO dibuat</span>}>Daftar anggaran</SectionTitle>
          {budgets.length === 0 ? (
            <EmptyState title="Belum ada anggaran" />
          ) : (
            <div className="space-y-3.5">
              {budgets.map((b) => {
                const pct = b.amount > 0 ? Math.min(100, (b.usedAmount / b.amount) * 100) : 0;
                const over = b.usedAmount > b.amount;
                return (
                  <div key={b.id}>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold">
                        {b.name} <span className="font-normal text-ink/45">· {b.branchName} · {b.period} · {b.costCenter}</span>
                      </span>
                      <span className="num text-ink/55">
                        terpakai {formatIDR(b.usedAmount)} / {formatIDR(b.amount)}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-violet-soft">
                      <div className={`h-full rounded-full ${over ? "bg-coral" : pct > 80 ? "bg-sun" : "bg-violet"}`} style={{ width: `${Math.max(2, pct)}%` }} />
                    </div>
                    <p className="num mt-1 text-[11px] text-ink/45">
                      Sisa {formatIDR(Math.max(0, b.amount - b.usedAmount))} ({Math.round(pct)}% terpakai)
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {toast && (
        <div role="status" className={`sheet-in fixed bottom-5 left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-lg ${toast.kind === "ok" ? "bg-violet text-white" : "bg-[#fbeceb] text-coral"}`}>
          {toast.kind === "ok" ? <CheckCircle size={15} weight="light" /> : <WarningCircle size={15} weight="light" />}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
