"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, DownloadSimple, Plus, Trash, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, formatDate } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

type CoaRow = { id: string; code: string; name: string; type: string; debit: number; credit: number; balance: number };
type EntryRow = { id: string; journalNo: string; date: string; type: string; memo: string; refType: string | null; lines: { id: string; code: string; name: string; debit: number; credit: number }[] };

const TYPE_LABEL: Record<string, string> = { ASSET: "Aset", LIABILITY: "Liabilitas", EQUITY: "Ekuitas", REVENUE: "Pendapatan", COGS: "HPP", EXPENSE: "Beban" };
const JOURNAL_TYPE: Record<string, string> = { AUTO: "Otomatis", MANUAL: "Manual", RECURRING: "Berulang", DEPRECIATION: "Penyusutan", CLOSING: "Penutup" };

export default function AccountingClient({
  branch,
  period,
  coa,
  totalDebit,
  totalCredit,
  entries,
  tax,
  balanceSheet,
  cashFlow,
  closings,
}: {
  branch: { id: string; name: string };
  period: string;
  coa: CoaRow[];
  totalDebit: number;
  totalCredit: number;
  entries: EntryRow[];
  tax: { vatOut: number; vatIn: number; dpp: number; vatByDay: [string, { dpp: number; ppn: number }][] };
  balanceSheet: { assets: number; liabilities: number; equity: number; profit: number; revenue: number; cogs: number; expense: number; balanced: boolean; assetRows: { code: string; name: string; balance: number }[]; liabilityRows: { code: string; name: string; balance: number }[] };
  cashFlow: { operating: number; investing: number; other: number; net: number };
  closings: { id: string; period: string; scope: string; closedAt: string; notes: string | null }[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"coa" | "journal" | "tax" | "reports" | "closing">("coa");
  const [closePeriod, setClosePeriod] = useState(period);
  const [closeNotes, setCloseNotes] = useState("");
  const [closingBusy, setClosingBusy] = useState(false);
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<{ code: string; debit: string; credit: string }[]>([
    { code: "", debit: "", credit: "" },
    { code: "", debit: "", credit: "" },
  ]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const totalDr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const balanced = Math.abs(totalDr - totalCr) < 0.01 && totalDr > 0;

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4200);
  }

  async function closePeriodSubmit() {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(closePeriod)) return notify("err", "Periode harus YYYY-MM");
    if (!window.confirm(`Tutup buku periode ${closePeriod} untuk semua cabang? Jurnal pada periode ini tidak bisa diposting lagi.`)) return;
    setClosingBusy(true);
    const res = await fetch("/api/accounting/closing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ period: closePeriod, scope: "ALL", notes: closeNotes }),
    });
    const data = await res.json().catch(() => ({}));
    setClosingBusy(false);
    if (!res.ok) return notify("err", data.error || "Gagal menutup periode");
    notify("ok", `Periode ${closePeriod} ditutup`);
    setCloseNotes("");
    router.refresh();
  }

  async function submitJournal() {
    if (!memo.trim()) return notify("err", "Memo jurnal wajib diisi");
    if (!balanced) return notify("err", "Total debit dan kredit harus sama");
    setBusy(true);
    const res = await fetch("/api/accounting/journals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branchId: branch.id, memo, lines: lines.filter((l) => l.code).map((l) => ({ code: l.code, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })) }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return notify("err", data.error || "Jurnal gagal disimpan");
    notify("ok", `Jurnal manual ${data.entry.journalNo} diposting`);
    setMemo("");
    setLines([{ code: "", debit: "", credit: "" }, { code: "", debit: "", credit: "" }]);
    router.refresh();
  }

  function downloadCsv(filename: string, rows: (string | number)[][]) {
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Akuntansi & Pajak" description={`Chart of Account, jurnal otomatis/manual, dan rekap PPN ${branch.name} periode ${period}.`} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <p className="text-xs font-semibold text-ink/50">Neraca saldo (all-time)</p>
          <div className="mt-3 flex items-baseline gap-3">
            <p className="display num text-3xl font-semibold text-violet">{formatIDR(totalDebit)}</p>
            <Badge tone={Math.abs(totalDebit - totalCredit) < 1 ? "mint" : "coral"}>{Math.abs(totalDebit - totalCredit) < 1 ? "Seimbang" : "Tidak seimbang"}</Badge>
          </div>
          <p className="num mt-1 text-[11px] text-ink/45">Total kredit {formatIDR(totalCredit)}</p>
        </Card>
        <Card className="lg:col-span-8" delay={1}>
          <p className="text-xs font-semibold text-ink/50">PPN bulan {period}</p>
          <div className="mt-3 grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4">
            <div>
              <p className="text-[11px] text-ink/45">DPP penjualan</p>
              <p className="num mt-0.5 text-sm font-semibold">{formatIDR(tax.dpp)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink/45">PPN keluaran</p>
              <p className="num mt-0.5 text-sm font-semibold">{formatIDR(tax.vatOut)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink/45">Estimasi PPN masukan</p>
              <p className="num mt-0.5 text-sm font-semibold">{formatIDR(tax.vatIn)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink/45">Kurang bayar (estimasi)</p>
              <p className="num mt-0.5 text-sm font-semibold text-violet">{formatIDR(Math.max(0, tax.vatOut - tax.vatIn))}</p>
            </div>
          </div>
          <p className="mt-3 text-[11px] text-ink/45">Rekap harian dapat diunduh sebagai CSV untuk pelaporan ke CORETAX DJP.</p>
        </Card>
      </div>

      <div className="rise flex flex-wrap gap-1.5 rounded-full bg-white/70 p-1.5 ring-1 ring-violet/8 sm:w-fit">
        {[
          ["coa", "Chart of Account"],
          ["journal", "Jurnal umum"],
          ["tax", "Pajak & ekspor"],
          ["reports", "Neraca & arus kas"],
          ["closing", "Tutup buku"],
        ].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key as typeof tab)} className={`rounded-full px-4 py-2 text-xs font-semibold transition-all duration-500 ${tab === key ? "bg-violet text-white" : "text-ink/55 hover:bg-violet-soft"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "coa" && (
        <Card delay={1} coreClassName="p-5">
          <SectionTitle aside={<span className="text-[11px] text-ink/40">Saldo per {branch.name}</span>}>Chart of Account</SectionTitle>
          <div className="thin-scroll -mx-2 overflow-x-auto px-2">
            <table className="table">
              <thead>
                <tr>
                  <th>Kode</th>
                  <th>Nama akun</th>
                  <th>Tipe</th>
                  <th className="text-right">Debit</th>
                  <th className="text-right">Kredit</th>
                  <th className="text-right">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {coa.map((a) => (
                  <tr key={a.id}>
                    <td className="num font-semibold">{a.code}</td>
                    <td>{a.name}</td>
                    <td><Badge tone="lavender">{TYPE_LABEL[a.type] || a.type}</Badge></td>
                    <td className="num text-right text-ink/55">{a.debit ? formatIDR(a.debit) : "—"}</td>
                    <td className="num text-right text-ink/55">{a.credit ? formatIDR(a.credit) : "—"}</td>
                    <td className="num text-right font-semibold">{formatIDR(a.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "journal" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-5" delay={1}>
            <SectionTitle>Jurnal manual / memorial</SectionTitle>
            <div className="space-y-3">
              <label className="block">
                <span className="field-label">Memo</span>
                <input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Contoh: penyesuaian biaya bank" />
              </label>
              {lines.map((l, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_96px_96px_36px] items-end gap-2">
                  <label>
                    <span className="field-label">Akun</span>
                    <select className="select !text-xs" value={l.code} onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, code: e.target.value } : x)))}>
                      <option value="">Pilih…</option>
                      {coa.map((a) => (
                        <option key={a.code} value={a.code}>{a.code} · {a.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">Debit</span>
                    <input type="number" min={0} className="input num !text-xs" value={l.debit} onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, debit: e.target.value } : x)))} />
                  </label>
                  <label>
                    <span className="field-label">Kredit</span>
                    <input type="number" min={0} className="input num !text-xs" value={l.credit} onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, credit: e.target.value } : x)))} />
                  </label>
                  <button aria-label="Hapus baris" onClick={() => setLines((prev) => (prev.length > 2 ? prev.filter((_, i) => i !== idx) : prev))} className="mb-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-[#fbeceb] text-coral">
                    <Trash size={14} weight="light" />
                  </button>
                </div>
              ))}
              <button onClick={() => setLines((prev) => [...prev, { code: "", debit: "", credit: "" }])} className="btn btn-ghost btn-sm">
                <Plus size={13} weight="bold" /> Tambah baris
              </button>
              <div className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-xs font-semibold ${balanced ? "bg-[#e2f2eb] text-mint" : "bg-violet-soft/60 text-ink/60"}`}>
                <span>Debit {formatIDR(totalDr)} · Kredit {formatIDR(totalCr)}</span>
                <span>{balanced ? "Seimbang" : "Belum seimbang"}</span>
              </div>
              <button onClick={submitJournal} disabled={busy || !balanced} className="btn btn-sun w-full">
                {busy ? "Memposting…" : "Posting jurnal"}
              </button>
            </div>
          </Card>

          <Card className="xl:col-span-7" delay={2} coreClassName="p-5">
            <SectionTitle aside={<span className="text-[11px] text-ink/40">25 jurnal terakhir</span>}>Buku jurnal</SectionTitle>
            <div className="thin-scroll max-h-[70dvh] space-y-2.5 overflow-y-auto pr-1">
              {entries.length === 0 && <EmptyState title="Belum ada jurnal" />}
              {entries.map((e) => (
                <div key={e.id} className="rounded-2xl border border-violet/8 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold">{e.journalNo} · {e.memo}</p>
                      <p className="num text-[11px] text-ink/45">{formatDate(e.date, true)}</p>
                    </div>
                    <Badge tone={e.type === "AUTO" ? "mint" : e.type === "MANUAL" ? "lavender" : "olive"}>{JOURNAL_TYPE[e.type] || e.type}</Badge>
                  </div>
                  <table className="mt-2 w-full text-[11px]">
                    <tbody>
                      {e.lines.map((l) => (
                        <tr key={l.id}>
                          <td className="py-0.5 pr-2 text-ink/55">{l.code} {l.name}</td>
                          <td className="num py-0.5 text-right text-ink/70">{l.debit ? formatIDR(l.debit) : ""}</td>
                          <td className="num py-0.5 text-right text-ink/70">{l.credit ? formatIDR(l.credit) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === "reports" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-7" delay={1}>
            <SectionTitle aside={<Badge tone={balanceSheet.balanced ? "mint" : "coral"}>{balanceSheet.balanced ? "Seimbang" : "Selisih"}</Badge>}>Neraca & laba rugi ({branch.name})</SectionTitle>
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr><th>Pos</th><th className="text-right">Nilai</th></tr>
                </thead>
                <tbody>
                  <tr><td className="font-semibold">Pendapatan</td><td className="num text-right">{formatIDR(balanceSheet.revenue)}</td></tr>
                  <tr><td>Harga pokok penjualan</td><td className="num text-right">−{formatIDR(balanceSheet.cogs)}</td></tr>
                  <tr><td>Beban operasional & lainnya</td><td className="num text-right">−{formatIDR(balanceSheet.expense)}</td></tr>
                  <tr><td className="font-semibold">Laba bersih berjalan</td><td className="num text-right font-semibold">{formatIDR(balanceSheet.profit)}</td></tr>
                  <tr><td className="pt-4 font-semibold">Aset</td><td className="num pt-4 text-right font-semibold">{formatIDR(balanceSheet.assets)}</td></tr>
                  {balanceSheet.assetRows.map((r) => (
                    <tr key={r.code}><td className="pl-4 text-ink/60">{r.code} · {r.name}</td><td className="num text-right text-ink/60">{formatIDR(r.balance)}</td></tr>
                  ))}
                  <tr><td className="font-semibold">Liabilitas</td><td className="num text-right font-semibold">{formatIDR(balanceSheet.liabilities)}</td></tr>
                  {balanceSheet.liabilityRows.map((r) => (
                    <tr key={r.code}><td className="pl-4 text-ink/60">{r.code} · {r.name}</td><td className="num text-right text-ink/60">{formatIDR(r.balance)}</td></tr>
                  ))}
                  <tr><td className="font-semibold">Ekuitas (termasuk laba berjalan)</td><td className="num text-right font-semibold">{formatIDR(balanceSheet.equity)}</td></tr>
                  <tr><td className="font-semibold">Total liabilitas + ekuitas</td><td className="num text-right font-semibold">{formatIDR(balanceSheet.liabilities + balanceSheet.equity)}</td></tr>
                </tbody>
              </table>
            </div>
          </Card>
          <Card className="xl:col-span-5" delay={2}>
            <SectionTitle>Arus kas (mutasi kas & bank)</SectionTitle>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-ink/60">Operasi</span><span className="num font-semibold">{formatIDR(cashFlow.operating)}</span></div>
              <div className="flex justify-between"><span className="text-ink/60">Investasi (aset tetap)</span><span className="num font-semibold">{formatIDR(cashFlow.investing)}</span></div>
              <div className="flex justify-between"><span className="text-ink/60">Lainnya (jurnal manual)</span><span className="num font-semibold">{formatIDR(cashFlow.other)}</span></div>
              <div className="flex justify-between border-t border-violet/10 pt-3"><span className="font-semibold">Arus kas bersih</span><span className="num font-semibold text-violet">{formatIDR(cashFlow.net)}</span></div>
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-ink/45">Dihitung dari semua jurnal cabang pada akun Kas (1001) dan Bank (1002). Saldo awal tidak tercatat karena pembukuan dimulai dari jurnal sistem.</p>
          </Card>
        </div>
      )}

      {tab === "closing" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-4">
            <SectionTitle>Tutup periode buku</SectionTitle>
            <div className="space-y-3">
              <label className="block">
                <span className="field-label">Periode (YYYY-MM, WIB)</span>
                <input className="input num" value={closePeriod} onChange={(e) => setClosePeriod(e.target.value)} placeholder="2026-12" />
              </label>
              <label className="block">
                <span className="field-label">Catatan</span>
                <input className="input" value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} placeholder="Stok opname & rekonsiliasi selesai" />
              </label>
              <button onClick={closePeriodSubmit} disabled={closingBusy} className="btn btn-sun w-full">
                {closingBusy ? "Menutup…" : "Tutup buku (semua cabang)"}
              </button>
              <p className="text-[11px] leading-relaxed text-ink/45">Setelah periode ditutup, jurnal otomatis maupun manual bertanggal di periode tersebut ditolak. Tutup buku dilakukan setelah rekonsiliasi dan laporan diperiksa.</p>
            </div>
          </Card>
          <Card className="xl:col-span-8" delay={1} coreClassName="p-5">
            <SectionTitle>Periode yang sudah ditutup</SectionTitle>
            {closings.length === 0 ? (
              <EmptyState title="Belum ada periode ditutup" description="Periode yang ditutup akan terkunci dari posting jurnal baru." />
            ) : (
              <div className="thin-scroll -mx-2 overflow-x-auto px-2">
                <table className="table">
                  <thead>
                    <tr><th>Periode</th><th>Cakupan</th><th>Ditutup</th><th>Catatan</th></tr>
                  </thead>
                  <tbody>
                    {closings.map((c) => (
                      <tr key={c.id}>
                        <td className="num font-semibold">{c.period}</td>
                        <td>{c.scope}</td>
                        <td className="num text-ink/55">{formatDate(c.closedAt, true)}</td>
                        <td className="text-ink/55">{c.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "tax" && (
        <Card delay={1}>
          <SectionTitle
            aside={
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => downloadCsv(`ppn-harian-${branch.name}-${period}.csv`, [["Tanggal", "DPP", "PPN Keluaran"], ...tax.vatByDay.map(([d, v]) => [d, Math.round(v.dpp), Math.round(v.ppn)])])}
                  className="btn btn-soft btn-sm"
                >
                  <DownloadSimple size={14} weight="light" /> CSV PPN harian
                </button>
                <button
                  onClick={() => downloadCsv(`jurnal-${branch.name}-${period}.csv`, [["No Jurnal", "Tanggal", "Tipe", "Memo", "Kode Akun", "Nama Akun", "Debit", "Kredit"], ...entries.flatMap((e) => e.lines.map((l) => [e.journalNo, e.date.slice(0, 10), e.type, e.memo, l.code, l.name, l.debit, l.credit]))])}
                  className="btn btn-soft btn-sm"
                >
                  <DownloadSimple size={14} weight="light" /> CSV jurnal
                </button>
              </div>
            }
          >
            Rekap PPN harian periode {period}
          </SectionTitle>
          {tax.vatByDay.length === 0 ? (
            <EmptyState title="Belum ada transaksi kena PPN bulan ini" description="Rekap muncul setelah ada penjualan dibayar pada bulan berjalan." />
          ) : (
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th className="text-right">DPP</th>
                    <th className="text-right">PPN keluaran</th>
                    <th className="text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {tax.vatByDay.map(([d, v]) => (
                    <tr key={d}>
                      <td className="num">{d}</td>
                      <td className="num text-right">{formatIDR(v.dpp)}</td>
                      <td className="num text-right">{formatIDR(v.ppn)}</td>
                      <td className="num text-right font-semibold">{formatIDR(v.dpp + v.ppn)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {toast && (
        <div role="status" className={`sheet-in fixed bottom-5 left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-lg ${toast.kind === "ok" ? "bg-violet text-white" : "bg-[#fbeceb] text-coral"}`}>
          {toast.kind === "ok" ? <CheckCircle size={15} weight="light" /> : <WarningCircle size={15} weight="light" />}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
