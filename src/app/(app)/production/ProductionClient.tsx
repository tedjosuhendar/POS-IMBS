"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Factory, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, formatDate, formatNumber } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

type BomView = {
  id: string;
  name: string;
  productType: string;
  productName: string;
  productUnit: string;
  outputQty: number;
  notes: string | null;
  lines: { id: string; name: string; unit: string; qty: number; cost: number; stockQty: number }[];
};
type ProdRow = { id: string; prodNo: string; qty: number; status: string; materialCost: number; notes: string | null; createdAt: string; completedAt: string | null; bomName: string };

export default function ProductionClient({
  branch,
  boms,
  productionOrders,
}: {
  branch: { id: string; name: string };
  boms: BomView[];
  productionOrders: ProdRow[];
}) {
  const router = useRouter();
  const [bomId, setBomId] = useState(boms.find((b) => b.productType === "STOCK")?.id || boms[0]?.id || "");
  const [qty, setQty] = useState("1");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const selected = boms.find((b) => b.id === bomId);
  const estimated = selected ? selected.lines.reduce((s, l) => s + l.qty * l.cost, 0) * (Number(qty) || 0) : 0;

  async function produce() {
    if (!bomId) return;
    setBusy(true);
    const res = await fetch("/api/production/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId: branch.id, bomId, qty: Number(qty) || 1, notes }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setToast({ kind: "err", msg: data.error || "Produksi gagal" });
      setTimeout(() => setToast(null), 4200);
      return;
    }
    setToast({ kind: "ok", msg: `Produksi ${data.order.prodNo} selesai. Hasil ${formatNumber(data.outputQty)} ${data.order.qty > 0 ? (selected?.productUnit || "") : ""} dengan HPP bahan ${formatIDR(data.order.materialCost)}` });
    setTimeout(() => setToast(null), 5000);
    setNotes("");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Produksi & Resep" description={`Resep bertingkat (multi-level BOM), HPP otomatis, dan Production Order untuk ${branch.name}.`} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-5" delay={1}>
          <SectionTitle>Production Order</SectionTitle>
          <div className="space-y-3">
            <label className="block">
              <span className="field-label">Resep / BOM</span>
              <select className="select" value={bomId} onChange={(e) => setBomId(e.target.value)}>
                {boms.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {b.productType === "STOCK" ? "setengah jadi" : "menu"}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="field-label">Jumlah batch</span>
              <input type="number" min={0.1} step="0.1" className="input num" value={qty} onChange={(e) => setQty(e.target.value)} />
            </label>
            <label className="block">
              <span className="field-label">Catatan</span>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Contoh: stok sambal untuk akhir pekan" />
            </label>
            {selected && (
              <div className="rounded-2xl bg-violet-soft/50 p-3.5 text-xs">
                <p className="font-semibold">Kebutuhan bahan & estimasi HPP</p>
                <ul className="mt-2 space-y-1 text-ink/60">
                  {selected.lines.map((l) => {
                    const need = l.qty * (Number(qty) || 0);
                    const enough = l.stockQty >= need;
                    return (
                      <li key={l.id} className="flex justify-between gap-2">
                        <span>{l.name}</span>
                        <span className={`num ${enough ? "" : "font-semibold text-coral"}`}>
                          {formatNumber(need)} {l.unit} {enough ? "" : `(stok ${formatNumber(l.stockQty)})`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-2 flex justify-between border-t border-violet/10 pt-2 font-semibold">
                  <span>Estimasi HPP bahan</span>
                  <span className="num text-violet">{formatIDR(estimated)}</span>
                </div>
                <p className="mt-1 text-[11px] text-ink/45">
                  Hasil: {formatNumber(selected.outputQty * (Number(qty) || 0))} {selected.productUnit}
                </p>
              </div>
            )}
            <button onClick={produce} disabled={busy || !bomId} className="btn btn-sun w-full">
              <Factory size={16} weight="light" /> {busy ? "Memproduksi…" : "Jalankan produksi"}
            </button>
            <p className="text-[11px] leading-relaxed text-ink/45">Bahan baku langsung dipotong dari stok cabang aktif dan hasil produksi masuk stok. BOM bertingkat dihitung otomatis.</p>
          </div>
        </Card>

        <div className="space-y-4 xl:col-span-7">
          <Card delay={2}>
            <SectionTitle>Riwayat produksi {branch.name}</SectionTitle>
            {productionOrders.length === 0 ? (
              <EmptyState title="Belum ada produksi" description="Production order yang dijalankan akan tampil di sini." />
            ) : (
              <div className="thin-scroll -mx-2 overflow-x-auto px-2">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Nomor</th>
                      <th>Resep</th>
                      <th className="text-right">Batch</th>
                      <th className="text-right">HPP bahan</th>
                      <th>Status</th>
                      <th>Selesai</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productionOrders.map((o) => (
                      <tr key={o.id}>
                        <td className="font-semibold">{o.prodNo}</td>
                        <td className="text-ink/65">{o.bomName}</td>
                        <td className="num text-right">{formatNumber(o.qty)}</td>
                        <td className="num text-right font-semibold">{formatIDR(o.materialCost)}</td>
                        <td><Badge tone={o.status === "DONE" ? "mint" : "sun"}>{o.status === "DONE" ? "Selesai" : "Direncanakan"}</Badge></td>
                        <td className="num text-ink/50">{o.completedAt ? formatDate(o.completedAt, true) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card delay={3}>
            <SectionTitle aside={<span className="text-[11px] text-ink/40">{boms.length} resep</span>}>Daftar BOM / resep</SectionTitle>
            <div className="space-y-2.5">
              {boms.map((b) => (
                <details key={b.id} className="group rounded-2xl border border-violet/8 p-4 open:bg-violet-soft/30">
                  <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                    <span>
                      {b.name}
                      <span className="ml-2 font-normal text-ink/45">{b.productName} · hasil {formatNumber(b.outputQty)} {b.productUnit}</span>
                    </span>
                    <Badge tone={b.productType === "STOCK" ? "olive" : "lavender"}>{b.productType === "STOCK" ? "Setengah jadi" : "Menu"}</Badge>
                  </summary>
                  <ul className="mt-3 space-y-1 border-t border-violet/8 pt-3 text-[11px] text-ink/60">
                    {b.lines.map((l) => (
                      <li key={l.id} className="flex justify-between gap-3">
                        <span>{l.name}</span>
                        <span className="num">
                          {formatNumber(l.qty)} {l.unit} · {formatIDR(l.qty * l.cost)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          </Card>
        </div>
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
