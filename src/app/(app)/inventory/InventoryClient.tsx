"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowClockwise, CheckCircle, Plus, Trash, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, formatDate, formatNumber } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState, badgeTone } from "@/components/ui";

type ItemLite = { id: string; name: string; unit: string; cost: number; min: number };
type StockRow = { id: string; sku: string; name: string; unit: string; category: string; qty: number; min: number; cost: number; value: number };
type TransferRow = { id: string; transferNo: string; fromName: string; toName: string; toBranchId: string; status: string; mode: string; createdAt: string; items: { name: string; unit: string; qty: number; received: number }[] };
type AdjRow = { id: string; adjNo: string; reason: string; notes: string | null; createdAt: string; items: { name: string; unit: string; systemQty: number; countedQty: number; diff: number }[] };
type MovementRow = { id: string; itemName: string; unit: string; type: string; qty: number; note: string | null; createdAt: string };

const MOVEMENT_LABEL: Record<string, string> = {
  PURCHASE_RECEIPT: "Penerimaan PO",
  TRANSFER_IN: "Transfer masuk",
  TRANSFER_OUT: "Transfer keluar",
  PRODUCTION_IN: "Hasil produksi",
  PRODUCTION_OUT: "Bahan produksi",
  SALES_CONSUMPTION: "Pemakaian penjualan",
  ADJUSTMENT: "Penyesuaian",
  WASTAGE: "Waste / rusak",
  B2B_SALE: "Penjualan B2B",
  RETURN: "Retur",
};

const TRF_STATUS_LABEL: Record<string, string> = { REQUESTED: "Diminta", DELIVERED: "Dikirim", RECEIVED: "Diterima", CLOSED: "Selesai", CANCELLED: "Batal" };

export default function InventoryClient({
  lockFromBranchId,
  branch,
  branches,
  stockItems,
  stockRows,
  movements,
  transfers,
  adjustments,
}: {
  lockFromBranchId: string | null;
  branch: { id: string; name: string };
  branches: { id: string; name: string; type: string }[];
  stockItems: ItemLite[];
  stockRows: StockRow[];
  movements: MovementRow[];
  transfers: TransferRow[];
  adjustments: AdjRow[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"stock" | "transfer" | "opname" | "journal">("stock");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const central = branches.find((b) => b.type === "CENTRAL_KITCHEN") || branches[0];
  const [fromBranchId, setFromBranchId] = useState(lockFromBranchId || central.id);
  const [toBranchId, setToBranchId] = useState(branch.id === central.id ? branches.find((b) => b.id !== central.id)?.id || central.id : branch.id);
  const [trfRows, setTrfRows] = useState<{ itemId: string; qty: string }[]>([{ itemId: "", qty: "" }]);
  const [trfNotes, setTrfNotes] = useState("");

  const [adjReason, setAdjReason] = useState("STOCK_OPNAME");
  const [adjNotes, setAdjNotes] = useState("");
  const [adjRows, setAdjRows] = useState<{ itemId: string; countedQty: string }[]>([{ itemId: "", countedQty: "" }]);

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4000);
  }

  async function submitTransfer() {
    const items = trfRows.map((r) => ({ itemId: r.itemId, qty: Number(r.qty) })).filter((r) => r.itemId && r.qty > 0);
    if (items.length === 0) return notify("err", "Tambahkan minimal satu bahan dengan jumlah");
    setBusy(true);
    const res = await fetch("/api/inventory/transfers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromBranchId, toBranchId, mode: "SIMPLE", notes: trfNotes, items }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return notify("err", data.error || "Transfer gagal");
    notify("ok", `Transfer ${data.transfer.transferNo} dikirim. Terima di cabang tujuan.`);
    setTrfRows([{ itemId: "", qty: "" }]);
    setTrfNotes("");
    router.refresh();
  }

  async function receiveTransfer(id: string) {
    setBusy(true);
    const res = await fetch(`/api/inventory/transfers/${id}/receive`, { method: "POST" });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return notify("err", data.error || "Gagal menerima transfer");
    notify("ok", "Transfer diterima dan stok cabang bertambah");
    router.refresh();
  }

  async function submitAdjustment() {
    const items = adjRows.filter((r) => r.itemId && r.countedQty !== "").map((r) => ({ itemId: r.itemId, countedQty: Number(r.countedQty) }));
    if (items.length === 0) return notify("err", "Isi bahan dan jumlah hasil hitung");
    setBusy(true);
    const res = await fetch("/api/inventory/adjustments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId: branch.id, reason: adjReason, notes: adjNotes, items }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return notify("err", data.error || "Penyesuaian gagal");
    notify("ok", `Penyesuaian ${data.adjustment.adjNo} tersimpan dan stok diperbarui`);
    setAdjRows([{ itemId: "", countedQty: "" }]);
    setAdjNotes("");
    router.refresh();
  }

  const stockValue = stockRows.reduce((s, r) => s + r.value, 0);
  const lowCount = stockRows.filter((r) => r.qty <= r.min).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Persediaan"
        description={`Gudang dan stok bahan ${branch.name}. Nilai persediaan ${formatIDR(stockValue)} · ${lowCount} bahan di bawah minimum.`}
      />

      <div className="rise flex flex-wrap gap-1.5 rounded-full bg-white/70 p-1.5 ring-1 ring-violet/8 sm:w-fit">
        {[
          ["stock", "Stok bahan"],
          ["transfer", "Transfer"],
          ["opname", "Stock opname"],
          ["journal", "Buku mutasi"],
        ].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key as typeof tab)} className={`rounded-full px-4 py-2 text-xs font-semibold transition-all duration-500 ${tab === key ? "bg-violet text-white" : "text-ink/55 hover:bg-violet-soft"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "stock" && (
        <Card delay={1} coreClassName="p-5">
          <SectionTitle aside={<span className="text-[11px] text-ink/40">{stockRows.length} bahan</span>}>Stok di {branch.name}</SectionTitle>
          <div className="thin-scroll -mx-2 overflow-x-auto px-2">
            <table className="table">
              <thead>
                <tr>
                  <th>Bahan</th>
                  <th>Kategori</th>
                  <th className="text-right">Stok</th>
                  <th className="text-right">Minimum</th>
                  <th className="text-right">HPP / satuan</th>
                  <th className="text-right">Nilai</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {stockRows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <p className="font-semibold">{r.name}</p>
                      <p className="text-[11px] text-ink/40">{r.sku}</p>
                    </td>
                    <td className="whitespace-nowrap text-ink/55">{r.category}</td>
                    <td className="num whitespace-nowrap text-right font-semibold">
                      {formatNumber(r.qty)} {r.unit}
                    </td>
                    <td className="num whitespace-nowrap text-right text-ink/50">{formatNumber(r.min)}</td>
                    <td className="num whitespace-nowrap text-right text-ink/55">{formatIDR(r.cost)}</td>
                    <td className="num whitespace-nowrap text-right">{formatIDR(r.value)}</td>
                    <td>{r.qty <= 0 ? <Badge tone="coral">Habis</Badge> : r.qty <= r.min ? <Badge tone="sun">Menipis</Badge> : <Badge tone="mint">Aman</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "transfer" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-5" delay={1}>
            <SectionTitle>Kirim bahan (simple transfer)</SectionTitle>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Dari cabang</span>
                  <select className="select" value={fromBranchId} onChange={(e) => setFromBranchId(e.target.value)} disabled={!!lockFromBranchId}>
                    {(lockFromBranchId ? branches.filter((b) => b.id === lockFromBranchId) : branches).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="field-label">Ke cabang</span>
                  <select className="select" value={toBranchId} onChange={(e) => setToBranchId(e.target.value)}>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {trfRows.map((row, idx) => (
                <div key={idx} className="flex items-end gap-2">
                  <label className="flex-1">
                    <span className="field-label">Bahan</span>
                    <select className="select" value={row.itemId} onChange={(e) => setTrfRows((prev) => prev.map((r, i) => (i === idx ? { ...r, itemId: e.target.value } : r)))}>
                      <option value="">Pilih bahan…</option>
                      {stockItems.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} ({i.unit})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="w-28">
                    <span className="field-label">Jumlah</span>
                    <input type="number" min={0} className="input num" value={row.qty} onChange={(e) => setTrfRows((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))} />
                  </label>
                  <button aria-label="Hapus baris" onClick={() => setTrfRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))} className="mb-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#fbeceb] text-coral">
                    <Trash size={14} weight="light" />
                  </button>
                </div>
              ))}
              <button onClick={() => setTrfRows((prev) => [...prev, { itemId: "", qty: "" }])} className="btn btn-ghost btn-sm">
                <Plus size={13} weight="bold" /> Tambah bahan
              </button>
              <label className="block">
                <span className="field-label">Catatan</span>
                <input className="input" value={trfNotes} onChange={(e) => setTrfNotes(e.target.value)} placeholder="Contoh: kiriman rutin Senin" />
              </label>
              <button onClick={submitTransfer} disabled={busy} className="btn btn-sun w-full">
                {busy ? "Mengirim…" : "Kirim bahan"}
              </button>
              <p className="text-[11px] leading-relaxed text-ink/45">Stok langsung berkurang dari cabang asal. Cabang tujuan menekan &quot;Terima&quot; agar stoknya bertambah.</p>
            </div>
          </Card>

          <Card className="xl:col-span-7" delay={2} coreClassName="p-5">
            <SectionTitle>Daftar transfer</SectionTitle>
            {transfers.length === 0 ? (
              <EmptyState title="Belum ada transfer" description="Transfer bahan antar cabang akan tampil di sini." />
            ) : (
              <div className="space-y-2.5">
                {transfers.map((t) => (
                  <div key={t.id} className="rounded-2xl border border-violet/8 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold">
                          {t.transferNo} · {t.fromName} → {t.toName}
                        </p>
                        <p className="num text-[11px] text-ink/45">{formatDate(t.createdAt, true)} · {t.mode === "SIMPLE" ? "Simple transfer" : "Alur normal"}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={badgeTone(t.status)}>{TRF_STATUS_LABEL[t.status] || t.status}</Badge>
                        {t.status === "DELIVERED" && t.toBranchId === branch.id && (
                          <button onClick={() => receiveTransfer(t.id)} disabled={busy} className="btn btn-sun btn-sm">
                            <CheckCircle size={13} weight="light" /> Terima
                          </button>
                        )}
                      </div>
                    </div>
                    <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink/55">
                      {t.items.map((i, idx) => (
                        <li key={idx} className="num">
                          {i.name}: {formatNumber(i.received > 0 ? i.received : i.qty)} {i.unit}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "opname" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-5" delay={1}>
            <SectionTitle>Inventory adjustment</SectionTitle>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Tujuan</span>
                  <select className="select" value={adjReason} onChange={(e) => setAdjReason(e.target.value)}>
                    <option value="STOCK_OPNAME">Stock opname</option>
                    <option value="WASTAGE">Wastage / rusak</option>
                  </select>
                </label>
                <label>
                  <span className="field-label">Cabang</span>
                  <input className="input" value={branch.name} readOnly />
                </label>
              </div>
              {adjRows.map((row, idx) => {
                const chosen = stockItems.find((i) => i.id === row.itemId);
                return (
                  <div key={idx} className="flex items-end gap-2">
                    <label className="flex-1">
                      <span className="field-label">Bahan</span>
                      <select className="select" value={row.itemId} onChange={(e) => setAdjRows((prev) => prev.map((r, i) => (i === idx ? { ...r, itemId: e.target.value } : r)))}>
                        <option value="">Pilih bahan…</option>
                        {stockItems.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} ({i.unit})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="w-32">
                      <span className="field-label">Stok fisik {chosen ? `(${chosen.unit})` : ""}</span>
                      <input type="number" min={0} className="input num" value={row.countedQty} onChange={(e) => setAdjRows((prev) => prev.map((r, i) => (i === idx ? { ...r, countedQty: e.target.value } : r)))} />
                    </label>
                    <button aria-label="Hapus baris" onClick={() => setAdjRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))} className="mb-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#fbeceb] text-coral">
                      <Trash size={14} weight="light" />
                    </button>
                  </div>
                );
              })}
              <button onClick={() => setAdjRows((prev) => [...prev, { itemId: "", countedQty: "" }])} className="btn btn-ghost btn-sm">
                <Plus size={13} weight="bold" /> Tambah bahan
              </button>
              <label className="block">
                <span className="field-label">Catatan</span>
                <input className="input" value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} placeholder="Contoh: opname akhir minggu" />
              </label>
              <button onClick={submitAdjustment} disabled={busy} className="btn btn-sun w-full">
                {busy ? "Menyimpan…" : "Sesuaikan stok"}
              </button>
            </div>
          </Card>

          <Card className="xl:col-span-7" delay={2} coreClassName="p-5">
            <SectionTitle>Riwayat penyesuaian</SectionTitle>
            {adjustments.length === 0 ? (
              <EmptyState title="Belum ada penyesuaian" description="Hasil stock opname dan wastage tercatat di sini." />
            ) : (
              <div className="space-y-2.5">
                {adjustments.map((a) => (
                  <div key={a.id} className="rounded-2xl border border-violet/8 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold">
                        {a.adjNo} · {a.reason === "WASTAGE" ? "Wastage" : "Stock opname"}
                      </p>
                      <span className="num text-[11px] text-ink/45">{formatDate(a.createdAt, true)}</span>
                    </div>
                    {a.notes && <p className="mt-1 text-[11px] text-ink/50">{a.notes}</p>}
                    <ul className="mt-2 space-y-1 text-[11px] text-ink/60">
                      {a.items.map((i, idx) => (
                        <li key={idx} className="flex justify-between gap-3">
                          <span>{i.name}</span>
                          <span className="num">
                            sistem {formatNumber(i.systemQty)} → fisik {formatNumber(i.countedQty)} {i.unit}{" "}
                            <span className={i.diff < 0 ? "font-semibold text-coral" : i.diff > 0 ? "font-semibold text-mint" : ""}>
                              ({i.diff > 0 ? "+" : ""}
                              {formatNumber(i.diff)})
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "journal" && (
        <Card delay={1} coreClassName="p-5">
          <SectionTitle aside={<span className="text-[11px] text-ink/40">25 mutasi terakhir</span>}>Buku mutasi bahan (item journal)</SectionTitle>
          {movements.length === 0 ? (
            <EmptyState title="Belum ada mutasi" />
          ) : (
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Bahan</th>
                    <th>Jenis</th>
                    <th className="text-right">Jumlah</th>
                    <th>Catatan</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="num whitespace-nowrap text-ink/55">{formatDate(m.createdAt, true)}</td>
                      <td className="font-medium">{m.itemName}</td>
                      <td>
                        <Badge tone={m.qty < 0 ? "lavender" : "mint"}>{MOVEMENT_LABEL[m.type] || m.type}</Badge>
                      </td>
                      <td className={`num text-right font-semibold ${m.qty < 0 ? "text-coral" : "text-mint"}`}>
                        {m.qty > 0 ? "+" : ""}
                        {formatNumber(m.qty)} {m.unit}
                      </td>
                      <td className="text-ink/50">{m.note || "—"}</td>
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
