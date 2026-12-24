"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowClockwise, CheckCircle, Wrench, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, formatDate } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

type AssetRow = {
  id: string;
  code: string;
  name: string;
  category: string;
  purchaseDate: string;
  cost: number;
  salvageValue: number;
  usefulLifeMonths: number;
  accumulatedDepreciation: number;
  status: string;
  saleValue: number | null;
  disposedAt: string | null;
  depreciations: { id: string; period: string; amount: number; journalNo: string | null }[];
  maintenances: { id: string; date: string; description: string; cost: number }[];
};

export default function AssetsClient({ branch, period, assets }: { branch: { id: string; name: string }; period: string; assets: AssetRow[] }) {
  const router = useRouter();
  const [tab, setTab] = useState<"list" | "add">("list");
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [depPeriod, setDepPeriod] = useState(period);
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<"maintenance" | "sell" | null>(null);
  const [mDesc, setMDesc] = useState("");
  const [mCost, setMCost] = useState("");
  const [saleValue, setSaleValue] = useState("");
  const [form, setForm] = useState({ code: "", name: "", category: "Peralatan", purchaseDate: new Date().toISOString().slice(0, 10), cost: "", salvageValue: "0", usefulLifeMonths: "48" });

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4500);
  }

  const activeAssets = assets.filter((a) => a.status === "ACTIVE");
  const totalCost = assets.reduce((s, a) => s + a.cost, 0);
  const totalAccum = assets.reduce((s, a) => s + a.accumulatedDepreciation, 0);
  const bookValue = totalCost - totalAccum;

  async function addAsset() {
    if (!form.code || !form.name || !(Number(form.cost) > 0)) return notify("err", "Kode, nama, dan harga perolehan wajib diisi");
    setBusy("add");
    const res = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, branchId: branch.id, cost: Number(form.cost), salvageValue: Number(form.salvageValue) || 0, usefulLifeMonths: Number(form.usefulLifeMonths) }),
    });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menambah aset");
    notify("ok", `Aset ${data.asset.name} diaktifkan dan jurnal perolehan dibuat`);
    setForm({ code: "", name: "", category: "Peralatan", purchaseDate: new Date().toISOString().slice(0, 10), cost: "", salvageValue: "0", usefulLifeMonths: "48" });
    setTab("list");
    router.refresh();
  }

  async function runDepreciation() {
    setBusy("dep");
    const res = await fetch("/api/assets/depreciation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period: depPeriod }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menjalankan penyusutan");
    if (data.count === 0) return notify("ok", `Tidak ada aset yang perlu disusutkan untuk periode ${depPeriod}`);
    notify("ok", `Penyusutan ${depPeriod}: ${data.count} aset, total ${formatIDR(data.total)} dijurnal otomatis`);
    router.refresh();
  }

  async function submitMaintenance(assetId: string) {
    if (!mDesc.trim()) return notify("err", "Deskripsi pekerjaan wajib diisi");
    setBusy(assetId);
    const res = await fetch("/api/assets/maintenance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId, description: mDesc, cost: Number(mCost) || 0 }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal mencatat pemeliharaan");
    notify("ok", "Pemeliharaan tercatat dan beban dijurnal");
    setActionId(null);
    setActionType(null);
    setMDesc("");
    setMCost("");
    router.refresh();
  }

  async function sellAsset(assetId: string) {
    if (!(Number(saleValue) > 0)) return notify("err", "Harga jual wajib diisi");
    setBusy(assetId);
    const res = await fetch(`/api/assets/${assetId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "SELL", saleValue: Number(saleValue) }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menjual aset");
    notify("ok", `Aset ${data.asset.name} terjual. Laba/rugi dan jurnal sudah dihitung.`);
    setActionId(null);
    setActionType(null);
    setSaleValue("");
    router.refresh();
  }

  async function disposeAsset(assetId: string) {
    if (!window.confirm("Hapus aset ini dari daftar aktif? Jurnal penghapusan akan dibuat.")) return;
    setBusy(assetId);
    const res = await fetch(`/api/assets/${assetId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "DISPOSE" }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menghapus aset");
    notify("ok", `Aset ${data.asset.name} dihapus dan dijurnal`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Aset Tetap"
        description={`Aktivasi, pemeliharaan, penyusutan otomatis, penjualan, dan penghapusan aset ${branch.name}.`}
        actions={
          <div className="flex max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-violet/10 bg-white/70 p-1 pl-3 sm:rounded-full">
            <label htmlFor="dep-period" className="text-[11px] font-medium text-ink/50">Penyusutan periode</label>
            <input id="dep-period" type="month" className="input !w-auto !min-w-0 !rounded-full !border-0 !bg-violet-soft !py-1.5 !text-xs !font-semibold !text-violet" value={depPeriod} onChange={(e) => setDepPeriod(e.target.value)} />
            <button onClick={runDepreciation} disabled={busy === "dep"} className="btn btn-sun btn-sm">
              <ArrowClockwise size={13} weight="light" /> {busy === "dep" ? "Menghitung…" : "Jalankan"}
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-[11px] font-semibold text-ink/45">Harga perolehan</p>
          <p className="display num mt-1.5 text-2xl font-semibold">{formatIDR(totalCost)}</p>
        </Card>
        <Card delay={1}>
          <p className="text-[11px] font-semibold text-ink/45">Akumulasi penyusutan</p>
          <p className="display num mt-1.5 text-2xl font-semibold text-olive">{formatIDR(totalAccum)}</p>
        </Card>
        <Card delay={2}>
          <p className="text-[11px] font-semibold text-ink/45">Nilai buku · {activeAssets.length} aset aktif</p>
          <p className="display num mt-1.5 text-2xl font-semibold text-violet">{formatIDR(bookValue)}</p>
        </Card>
      </div>

      <div className="rise flex flex-wrap gap-1.5 rounded-full bg-white/70 p-1.5 ring-1 ring-violet/8 sm:w-fit">
        {[
          ["list", "Daftar aset"],
          ["add", "Tambah aset"],
        ].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key as typeof tab)} className={`rounded-full px-4 py-2 text-xs font-semibold transition-all duration-500 ${tab === key ? "bg-violet text-white" : "text-ink/55 hover:bg-violet-soft"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "add" && (
        <Card delay={1}>
          <SectionTitle>Aktivasi aset tetap</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label>
              <span className="field-label">Kode aset</span>
              <input className="input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="AST-007" />
            </label>
            <label className="lg:col-span-2">
              <span className="field-label">Nama aset</span>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Contoh: Blender Heavy Duty" />
            </label>
            <label>
              <span className="field-label">Kategori</span>
              <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {["Peralatan", "Mesin Produksi", "Elektronik", "Bangunan & Interior", "Kendaraan"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="field-label">Tanggal perolehan</span>
              <input type="date" className="input" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} />
            </label>
            <label>
              <span className="field-label">Harga perolehan (Rp)</span>
              <input type="number" min={0} className="input num" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            </label>
            <label>
              <span className="field-label">Nilai sisa (Rp)</span>
              <input type="number" min={0} className="input num" value={form.salvageValue} onChange={(e) => setForm({ ...form, salvageValue: e.target.value })} />
            </label>
            <label>
              <span className="field-label">Umur manfaat (bulan)</span>
              <input type="number" min={1} className="input num" value={form.usefulLifeMonths} onChange={(e) => setForm({ ...form, usefulLifeMonths: e.target.value })} />
            </label>
          </div>
          <p className="mt-3 text-[11px] text-ink/45">
            Penyusutan garis lurus {formatIDR(Math.max(0, ((Number(form.cost) || 0) - (Number(form.salvageValue) || 0)) / Math.max(1, Number(form.usefulLifeMonths) || 1)))} per bulan. Jurnal perolehan: Dr Peralatan & Mesin / Cr Bank.
          </p>
          <button onClick={addAsset} disabled={busy === "add"} className="btn btn-sun mt-4">
            {busy === "add" ? "Menyimpan…" : "Aktifkan aset"}
          </button>
        </Card>
      )}

      {tab === "list" && (
        <div className="space-y-4">
          {assets.length === 0 && (
            <Card>
              <EmptyState title="Belum ada aset di cabang ini" description="Tambahkan aset lewat tab Tambah aset." />
            </Card>
          )}
          {assets.map((a) => {
            const book = a.cost - a.accumulatedDepreciation;
            const monthly = (a.cost - a.salvageValue) / Math.max(1, a.usefulLifeMonths);
            const remainingMonths = monthly > 0 ? Math.ceil((book - a.salvageValue) / monthly) : 0;
            const open = actionId === a.id;
            return (
              <Card key={a.id} delay={1} coreClassName="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{a.code} · {a.name}</p>
                    <p className="mt-0.5 text-[11px] text-ink/45">
                      {a.category} · beli {formatDate(a.purchaseDate)} · umur {a.usefulLifeMonths} bulan · {formatIDR(monthly)}/bulan
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={a.status === "ACTIVE" ? "mint" : a.status === "SOLD" ? "lavender" : "coral"}>{a.status === "ACTIVE" ? "Aktif" : a.status === "SOLD" ? "Terjual" : "Dihapus"}</Badge>
                    {a.status === "ACTIVE" && (
                      <span className="num text-[11px] text-ink/45">sisa ±{remainingMonths} bln</span>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] text-ink/45">Harga perolehan</p>
                    <p className="num mt-0.5 text-sm font-semibold">{formatIDR(a.cost)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-ink/45">Akumulasi</p>
                    <p className="num mt-0.5 text-sm font-semibold">{formatIDR(a.accumulatedDepreciation)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-ink/45">Nilai buku</p>
                    <p className="num mt-0.5 text-sm font-semibold text-violet">{formatIDR(book)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-ink/45">{a.status === "SOLD" ? "Harga jual" : "Pemeliharaan"}</p>
                    <p className="num mt-0.5 text-sm font-semibold">{a.status === "SOLD" ? formatIDR(a.saleValue || 0) : formatIDR(a.maintenances.reduce((s, m) => s + m.cost, 0))}</p>
                  </div>
                </div>

                {a.depreciations.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {a.depreciations.map((d) => (
                      <span key={d.id} className="num rounded-full bg-violet-soft/70 px-2.5 py-1 text-[10px] font-medium text-violet/75">
                        {d.period} · {formatIDR(d.amount, true)}
                      </span>
                    ))}
                  </div>
                )}

                {a.maintenances.length > 0 && (
                  <p className="mt-2 text-[11px] text-ink/45">
                    Servis terakhir: {a.maintenances[0].description} ({formatIDR(a.maintenances[0].cost)}) · {formatDate(a.maintenances[0].date)}
                  </p>
                )}

                {a.status === "ACTIVE" && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-violet/8 pt-3">
                    <button onClick={() => { setActionId(open && actionType === "maintenance" ? null : a.id); setActionType("maintenance"); }} className="btn btn-soft btn-sm">
                      <Wrench size={13} weight="light" /> Pemeliharaan
                    </button>
                    <button onClick={() => { setActionId(open && actionType === "sell" ? null : a.id); setActionType("sell"); }} className="btn btn-soft btn-sm">
                      Jual aset
                    </button>
                    <button onClick={() => disposeAsset(a.id)} disabled={busy === a.id} className="btn btn-danger btn-sm">
                      Hapus aset
                    </button>
                  </div>
                )}

                {open && actionType === "maintenance" && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 rounded-2xl bg-violet-soft/60 p-3">
                    <label className="flex-1">
                      <span className="field-label">Deskripsi pekerjaan</span>
                      <input className="input !py-2 !text-xs" value={mDesc} onChange={(e) => setMDesc(e.target.value)} placeholder="Contoh: servis rutin bulanan" />
                    </label>
                    <label className="w-36">
                      <span className="field-label">Biaya (Rp)</span>
                      <input type="number" min={0} className="input num !py-2 !text-xs" value={mCost} onChange={(e) => setMCost(e.target.value)} />
                    </label>
                    <button onClick={() => submitMaintenance(a.id)} disabled={busy === a.id} className="btn btn-sun btn-sm">
                      {busy === a.id ? "…" : "Simpan"}
                    </button>
                  </div>
                )}
                {open && actionType === "sell" && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 rounded-2xl bg-violet-soft/60 p-3">
                    <label className="flex-1">
                      <span className="field-label">Harga jual (Rp) · nilai buku {formatIDR(book)}</span>
                      <input type="number" min={0} className="input num !py-2 !text-xs" value={saleValue} onChange={(e) => setSaleValue(e.target.value)} />
                    </label>
                    <button onClick={() => sellAsset(a.id)} disabled={busy === a.id} className="btn btn-sun btn-sm">
                      {busy === a.id ? "…" : "Jual aset"}
                    </button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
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
