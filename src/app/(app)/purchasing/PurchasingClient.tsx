"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Plus, Trash, Truck, Wallet, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, formatDate, formatNumber } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState, badgeTone } from "@/components/ui";

type ItemLite = { id: string; name: string; unit: string; cost: number };
type OrderRow = {
  id: string;
  poNo: string;
  supplierName: string;
  budgetName: string | null;
  status: string;
  total: number;
  paidAmount: number;
  notes: string | null;
  createdAt: string;
  expectedAt: string | null;
  items: { id: string; name: string; unit: string; qty: number; price: number; receivedQty: number }[];
  receipts: { grNo: string; receivedAt: string }[];
  payments: { payNo: string; amount: number; paidAt: string }[];
};

const STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", ORDERED: "Dipesan", PARTIAL: "Sebagian", RECEIVED: "Diterima", CLOSED: "Selesai", CANCELLED: "Batal" };

export default function PurchasingClient({
  branch,
  period,
  suppliers,
  budgets,
  items,
  orders,
}: {
  branch: { id: string; name: string };
  period: string;
  suppliers: { id: string; name: string }[];
  budgets: { id: string; name: string; amount: number; usedAmount: number; period: string }[];
  items: ItemLite[];
  orders: OrderRow[];
}) {
  const router = useRouter();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || "");
  const [budgetId, setBudgetId] = useState("");
  const [expectedAt, setExpectedAt] = useState("");
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<{ itemId: string; qty: string; price: string }[]>([{ itemId: "", qty: "", price: "" }]);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [payFor, setPayFor] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("TRANSFER");
  const [newSupplier, setNewSupplier] = useState({ name: "", phone: "" });
  const [showSupplier, setShowSupplier] = useState(false);

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4200);
  }

  const totalDraft = rows.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.price) || 0), 0);
  const currentPeriodBudgets = budgets.filter((b) => b.period === period);

  async function createPo() {
    const payloadItems = rows.map((r) => ({ itemId: r.itemId, qty: Number(r.qty), price: Number(r.price) })).filter((r) => r.itemId && r.qty > 0);
    if (!supplierId) return notify("err", "Pilih supplier");
    if (payloadItems.length === 0) return notify("err", "Tambahkan minimal satu item");
    setBusy("create");
    const res = await fetch("/api/purchasing/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branchId: branch.id, supplierId, budgetId: budgetId || null, expectedAt: expectedAt || null, notes, items: payloadItems }),
    });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "PO gagal dibuat");
    notify("ok", `PO ${data.po.poNo} dibuat. Sisa anggaran sudah dipotong.`);
    setRows([{ itemId: "", qty: "", price: "" }]);
    setNotes("");
    setBudgetId("");
    router.refresh();
  }

  async function receive(id: string) {
    setBusy(id);
    const res = await fetch(`/api/purchasing/orders/${id}/receive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notes: "Diterima lengkap" }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menerima barang");
    notify("ok", `Penerimaan ${data.gr.grNo} tercatat. Stok bertambah dan utang usaha terbentuk.`);
    router.refresh();
  }

  async function pay(id: string) {
    setBusy(id);
    const res = await fetch(`/api/purchasing/orders/${id}/pay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: Number(payAmount) || undefined, method: payMethod }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Pembayaran gagal");
    notify("ok", `Pembayaran ${data.payment.payNo} tercatat`);
    setPayFor(null);
    setPayAmount("");
    router.refresh();
  }

  async function addSupplier() {
    if (!newSupplier.name) return notify("err", "Nama supplier wajib diisi");
    const res = await fetch("/api/suppliers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(newSupplier) });
    const data = await res.json();
    if (!res.ok) return notify("err", data.error || "Gagal menambah supplier");
    notify("ok", "Supplier ditambahkan");
    setNewSupplier({ name: "", phone: "" });
    setShowSupplier(false);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Pengadaan" description={`Purchase Order, penerimaan barang, dan pembayaran utang untuk ${branch.name}.`} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-5" delay={1}>
          <SectionTitle aside={<button onClick={() => setShowSupplier((v) => !v)} className="inline-flex min-h-8 items-center text-[11px] font-semibold text-violet hover:underline">{showSupplier ? "Tutup" : "+ Supplier baru"}</button>}>Buat Purchase Order</SectionTitle>

          {showSupplier && (
            <div className="mb-4 space-y-2 rounded-2xl bg-violet-soft/60 p-3">
              <input className="input !py-2 !text-xs" placeholder="Nama supplier" value={newSupplier.name} onChange={(e) => setNewSupplier({ ...newSupplier, name: e.target.value })} />
              <div className="flex gap-2">
                <input className="input !py-2 !text-xs" placeholder="Telepon" value={newSupplier.phone} onChange={(e) => setNewSupplier({ ...newSupplier, phone: e.target.value })} />
                <button onClick={addSupplier} className="btn btn-violet btn-sm shrink-0">Simpan</button>
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Supplier</span>
                <select className="select" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="field-label">Anggaran (opsional)</span>
                <select className="select" value={budgetId} onChange={(e) => setBudgetId(e.target.value)}>
                  <option value="">Tanpa anggaran</option>
                  {currentPeriodBudgets.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} · sisa {formatIDR(b.amount - b.usedAmount, true)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {rows.map((row, idx) => (
              <div key={idx} className="grid grid-cols-[1fr_84px_110px_36px] items-end gap-2">
                <label>
                  <span className="field-label">Bahan</span>
                  <select
                    className="select !text-xs"
                    value={row.itemId}
                    onChange={(e) => {
                      const it = items.find((i) => i.id === e.target.value);
                      setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, itemId: e.target.value, price: r.price || String(it?.cost ?? "") } : r)));
                    }}
                  >
                    <option value="">Pilih…</option>
                    {items.map((i) => (
                      <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="field-label">Qty</span>
                  <input type="number" min={0} className="input num !text-xs" value={row.qty} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))} />
                </label>
                <label>
                  <span className="field-label">Harga satuan</span>
                  <input type="number" min={0} className="input num !text-xs" value={row.price} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, price: e.target.value } : r)))} />
                </label>
                <button aria-label="Hapus baris" onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))} className="mb-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-[#fbeceb] text-coral">
                  <Trash size={14} weight="light" />
                </button>
              </div>
            ))}
            <button onClick={() => setRows((prev) => [...prev, { itemId: "", qty: "", price: "" }])} className="btn btn-ghost btn-sm">
              <Plus size={13} weight="bold" /> Tambah item
            </button>

            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Estimasi tiba</span>
                <input type="date" className="input" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
              </label>
              <label>
                <span className="field-label">Catatan</span>
                <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opsional" />
              </label>
            </div>

            <div className="flex items-center justify-between rounded-2xl bg-violet-soft/50 px-3.5 py-2.5 text-sm">
              <span className="text-ink/55">Total PO</span>
              <span className="num display text-xl font-semibold text-violet">{formatIDR(totalDraft)}</span>
            </div>

            <button onClick={createPo} disabled={busy === "create"} className="btn btn-sun w-full">
              {busy === "create" ? "Membuat…" : "Buat PO & potong anggaran"}
            </button>
          </div>
        </Card>

        <div className="space-y-4 xl:col-span-7">
          {orders.length === 0 ? (
            <Card delay={2}>
              <EmptyState title="Belum ada Purchase Order" description="PO yang dibuat untuk cabang ini akan tampil di sini." />
            </Card>
          ) : (
            orders.map((o) => {
              const remainingPay = o.total - o.paidAmount;
              const canReceive = o.status === "ORDERED" || o.status === "PARTIAL";
              return (
                <Card key={o.id} delay={2} coreClassName="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold">{o.poNo} · {o.supplierName}</p>
                      <p className="num mt-0.5 text-[11px] text-ink/45">
                        {formatDate(o.createdAt)} {o.budgetName ? `· ${o.budgetName}` : ""} {o.expectedAt ? `· estimasi ${formatDate(o.expectedAt)}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge tone={o.status === "RECEIVED" ? "mint" : badgeTone(o.status)}>{STATUS_LABEL[o.status] || o.status}</Badge>
                      {remainingPay <= 0.01 ? <Badge tone="mint">Lunas</Badge> : <Badge tone="coral">Sisa {formatIDR(remainingPay, true)}</Badge>}
                    </div>
                  </div>

                  <ul className="mt-3 space-y-1 text-xs text-ink/60">
                    {o.items.map((i) => (
                      <li key={i.id} className="flex justify-between gap-3">
                        <span>
                          {i.name} — {formatNumber(i.qty)} {i.unit} × {formatIDR(i.price)}
                          {i.receivedQty > 0 && <span className="text-mint"> · diterima {formatNumber(i.receivedQty)}</span>}
                        </span>
                        <span className="num">{formatIDR(i.qty * i.price)}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-violet/8 pt-3">
                    <div className="text-xs">
                      <span className="text-ink/50">Total </span>
                      <span className="num font-semibold text-violet">{formatIDR(o.total)}</span>
                      <span className="num text-ink/45"> · dibayar {formatIDR(o.paidAmount)}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {canReceive && (
                        <button onClick={() => receive(o.id)} disabled={busy === o.id} className="btn btn-violet btn-sm">
                          <Truck size={14} weight="light" /> {busy === o.id ? "Memproses…" : "Terima barang"}
                        </button>
                      )}
                      {remainingPay > 0.01 && o.status !== "ORDERED" && (
                        <button onClick={() => { setPayFor(payFor === o.id ? null : o.id); setPayAmount(String(remainingPay)); }} className="btn btn-soft btn-sm">
                          <Wallet size={14} weight="light" /> Bayar
                        </button>
                      )}
                      {remainingPay > 0.01 && o.status === "ORDERED" && (
                        <span className="self-center text-[11px] text-ink/40">Terima barang dulu untuk membayar</span>
                      )}
                    </div>
                  </div>

                  {payFor === o.id && (
                    <div className="mt-3 flex flex-wrap items-end gap-2 rounded-2xl bg-violet-soft/60 p-3">
                      <label className="flex-1">
                        <span className="field-label">Jumlah (maks {formatIDR(remainingPay)})</span>
                        <input type="number" className="input num !py-2 !text-xs" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                      </label>
                      <label>
                        <span className="field-label">Metode</span>
                        <select className="select !py-2 !text-xs" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                          <option value="TRANSFER">Transfer bank</option>
                          <option value="CASH">Tunai</option>
                        </select>
                      </label>
                      <button onClick={() => pay(o.id)} disabled={busy === o.id} className="btn btn-sun btn-sm">
                        {busy === o.id ? "…" : "Catat pembayaran"}
                      </button>
                    </div>
                  )}

                  {(o.receipts.length > 0 || o.payments.length > 0) && (
                    <p className="mt-2.5 text-[11px] text-ink/45">
                      {o.receipts.map((r) => `${r.grNo} diterima ${formatDate(r.receivedAt)}`).join(" · ")}
                      {o.receipts.length > 0 && o.payments.length > 0 ? " · " : ""}
                      {o.payments.map((p) => `${p.payNo} ${formatIDR(p.amount)}`).join(" · ")}
                    </p>
                  )}
                </Card>
              );
            })
          )}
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
