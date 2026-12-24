"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Handshake, Plus, Trash, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, formatDate, formatNumber } from "@/lib/money";
import { Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

type StockLite = { id: string; name: string; unit: string; qty: number; cost: number };
type SaleRow = { id: string; saleNo: string; partnerName: string; total: number; cogs: number; notes: string | null; createdAt: string; items: { id: string; name: string; unit: string; qty: number; price: number }[] };

export default function B2bClient({ branch, stock, sales }: { branch: { id: string; name: string }; stock: StockLite[]; sales: SaleRow[] }) {
  const router = useRouter();
  const [partnerName, setPartnerName] = useState("");
  const [method, setMethod] = useState("TRANSFER");
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<{ itemId: string; qty: string; price: string }[]>([{ itemId: "", qty: "", price: "" }]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const total = rows.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.price) || 0), 0);

  async function submit() {
    const items = rows.map((r) => ({ itemId: r.itemId, qty: Number(r.qty), price: Number(r.price) })).filter((r) => r.itemId && r.qty > 0);
    if (!partnerName.trim()) return notify("err", "Nama mitra wajib diisi");
    if (items.length === 0) return notify("err", "Tambahkan minimal satu bahan");
    setBusy(true);
    const res = await fetch("/api/b2b/sales", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromBranchId: branch.id, partnerName, method, notes, items }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return notify("err", data.error || "Penjualan gagal");
    notify("ok", `Penjualan ${data.sale.saleNo} tercatat. Pendapatan B2B dan HPP sudah dijurnal.`);
    setRows([{ itemId: "", qty: "", price: "" }]);
    setPartnerName("");
    setNotes("");
    router.refresh();
  }

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4500);
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Sales Material" description={`Penjualan bahan baku atau barang setengah jadi dari ${branch.name} ke mitra dan cabang lain.`} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-5" delay={1}>
          <SectionTitle>Catat penjualan B2B</SectionTitle>
          <div className="space-y-3">
            <label className="block">
              <span className="field-label">Nama mitra / franchisee</span>
              <input className="input" value={partnerName} onChange={(e) => setPartnerName(e.target.value)} placeholder="Contoh: Kafe Mitra Bintaro" />
            </label>
            {rows.map((row, idx) => {
              const it = stock.find((s) => s.id === row.itemId);
              return (
                <div key={idx} className="grid grid-cols-[1fr_80px_110px_36px] items-end gap-2">
                  <label>
                    <span className="field-label">Bahan {it ? `(stok ${formatNumber(it.qty)} ${it.unit})` : ""}</span>
                    <select
                      className="select !text-xs"
                      value={row.itemId}
                      onChange={(e) => {
                        const chosen = stock.find((s) => s.id === e.target.value);
                        setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, itemId: e.target.value, price: r.price || String(chosen ? Math.round(chosen.cost * 1.35) : "") } : r)));
                      }}
                    >
                      <option value="">Pilih…</option>
                      {stock.map((s) => (
                        <option key={s.id} value={s.id}>{s.name} ({s.unit})</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">Qty</span>
                    <input type="number" min={0} className="input num !text-xs" value={row.qty} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))} />
                  </label>
                  <label>
                    <span className="field-label">Harga jual</span>
                    <input type="number" min={0} className="input num !text-xs" value={row.price} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, price: e.target.value } : r)))} />
                  </label>
                  <button aria-label="Hapus baris" onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))} className="mb-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-[#fbeceb] text-coral">
                    <Trash size={14} weight="light" />
                  </button>
                </div>
              );
            })}
            <button onClick={() => setRows((prev) => [...prev, { itemId: "", qty: "", price: "" }])} className="btn btn-ghost btn-sm">
              <Plus size={13} weight="bold" /> Tambah bahan
            </button>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Pembayaran</span>
                <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="TRANSFER">Transfer bank</option>
                  <option value="CASH">Tunai</option>
                </select>
              </label>
              <label>
                <span className="field-label">Catatan</span>
                <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opsional" />
              </label>
            </div>
            <div className="flex items-center justify-between rounded-2xl bg-violet-soft/50 px-3.5 py-2.5 text-sm">
              <span className="text-ink/55">Total penjualan</span>
              <span className="num display text-xl font-semibold text-violet">{formatIDR(total)}</span>
            </div>
            <button onClick={submit} disabled={busy} className="btn btn-sun w-full">
              <Handshake size={16} weight="light" /> {busy ? "Menyimpan…" : "Catat penjualan B2B"}
            </button>
          </div>
        </Card>

        <Card className="xl:col-span-7" delay={2} coreClassName="p-5">
          <SectionTitle>Riwayat penjualan B2B</SectionTitle>
          {sales.length === 0 ? (
            <EmptyState title="Belum ada penjualan B2B" description="Penjualan bahan ke mitra akan tercatat di sini beserta HPP-nya." />
          ) : (
            <div className="space-y-2.5">
              {sales.map((s) => (
                <div key={s.id} className="rounded-2xl border border-violet/8 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold">{s.saleNo} · {s.partnerName}</p>
                      <p className="num text-[11px] text-ink/45">{formatDate(s.createdAt, true)}</p>
                    </div>
                    <div className="text-right">
                      <p className="num text-sm font-semibold text-violet">{formatIDR(s.total)}</p>
                      <p className="num text-[11px] text-ink/45">HPP {formatIDR(s.cogs)}</p>
                    </div>
                  </div>
                  <ul className="mt-2 space-y-1 text-[11px] text-ink/55">
                    {s.items.map((i) => (
                      <li key={i.id} className="flex justify-between gap-3">
                        <span>{i.name} — {formatNumber(i.qty)} {i.unit}</span>
                        <span className="num">{formatIDR(i.price)} / {i.unit}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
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
