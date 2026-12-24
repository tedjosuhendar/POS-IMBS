"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Coin, Ticket, UserPlus, WarningCircle } from "@phosphor-icons/react";
import { formatDate, formatIDR } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

type CustomerRow = { id: string; name: string; phone: string; email: string | null; points: number; tier: string; joinedAt: string; voucherCount: number };
type VoucherRow = { id: string; code: string; name: string; discountType: string; value: number; pointsCost: number; isRedeemed: boolean; customerName: string; createdAt: string };

const REWARDS = [
  { label: "Potongan Rp 10.000", name: "Potongan 10rb", discountType: "AMOUNT", value: 10000, pointsCost: 100 },
  { label: "Potongan Rp 25.000", name: "Potongan 25rb", discountType: "AMOUNT", value: 25000, pointsCost: 250 },
  { label: "Diskon 10%", name: "Diskon 10", discountType: "PERCENT", value: 10, pointsCost: 150 },
  { label: "Diskon 20%", name: "Diskon 20", discountType: "PERCENT", value: 20, pointsCost: 350 },
  { label: "Menu gratis (potongan Rp 35.000)", name: "Menu Gratis", discountType: "AMOUNT", value: 35000, pointsCost: 500 },
];

const TIER_TONE: Record<string, "neutral" | "olive" | "sun" | "violet"> = { BRONZE: "neutral", SILVER: "olive", GOLD: "sun", PLATINUM: "violet" };

export default function LoyaltyClient({ customers, vouchers }: { customers: CustomerRow[]; vouchers: VoucherRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [customerId, setCustomerId] = useState(customers[0]?.id || "");
  const [rewardIdx, setRewardIdx] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4500);
  }

  const selectedCustomer = customers.find((c) => c.id === customerId);
  const reward = REWARDS[rewardIdx];

  async function addCustomer() {
    if (!name.trim() || !phone.trim()) return notify("err", "Nama dan nomor telepon wajib diisi");
    setBusy("customer");
    const res = await fetch("/api/loyalty/customers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, phone, email }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menambah member");
    notify("ok", `Member ${data.customer.name} terdaftar`);
    setName("");
    setPhone("");
    setEmail("");
    router.refresh();
  }

  async function redeem() {
    if (!customerId) return notify("err", "Pilih pelanggan dulu");
    setBusy("voucher");
    const res = await fetch("/api/loyalty/vouchers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerId, ...reward }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menukar poin");
    notify("ok", `Voucher ${data.voucher.code} dibuat untuk ${selectedCustomer?.name || "pelanggan"}. Pakai kode ini di layar kasir.`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Loyalitas & Member" description="Kumpulkan poin dari transaksi online dan offline, kelola tier, dan tukar poin menjadi voucher." />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <SectionTitle>Daftar member baru</SectionTitle>
          <div className="space-y-3">
            <label className="block">
              <span className="field-label">Nama lengkap</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Sinta Maharani" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Nomor telepon</span>
                <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0812…" />
              </label>
              <label>
                <span className="field-label">Email (opsional)</span>
                <input type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
            </div>
            <button onClick={addCustomer} disabled={busy === "customer"} className="btn btn-soft w-full">
              <UserPlus size={16} weight="light" /> {busy === "customer" ? "Menyimpan…" : "Daftarkan member"}
            </button>
          </div>

          <div className="mt-6 border-t border-violet/8 pt-5">
            <SectionTitle>Tukar poin jadi voucher</SectionTitle>
            <div className="space-y-3">
              <label className="block">
                <span className="field-label">Pelanggan</span>
                <select className="select" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.points} poin
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="field-label">Hadiah</span>
                <select className="select" value={rewardIdx} onChange={(e) => setRewardIdx(Number(e.target.value))}>
                  {REWARDS.map((r, i) => (
                    <option key={r.label} value={i}>
                      {r.label} — {r.pointsCost} poin
                    </option>
                  ))}
                </select>
              </label>
              {selectedCustomer && (
                <p className={`rounded-xl px-3 py-2 text-[11px] ${selectedCustomer.points >= reward.pointsCost ? "bg-[#e2f2eb] text-mint" : "bg-[#fbeceb] text-coral"}`}>
                  {selectedCustomer.name} punya {selectedCustomer.points} poin · butuh {reward.pointsCost} poin · sisa {selectedCustomer.points - reward.pointsCost}
                </p>
              )}
              <button onClick={redeem} disabled={busy === "voucher" || !selectedCustomer || selectedCustomer.points < reward.pointsCost} className="btn btn-sun w-full">
                <Ticket size={16} weight="light" /> {busy === "voucher" ? "Memproses…" : "Terbitkan voucher"}
              </button>
            </div>
          </div>
        </Card>

        <div className="space-y-4 xl:col-span-8">
          <Card delay={1}>
            <SectionTitle aside={<span className="text-[11px] text-ink/40">{customers.length} member</span>}>Member & poin</SectionTitle>
            {customers.length === 0 ? (
              <EmptyState title="Belum ada member" />
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {customers.map((c) => (
                  <div key={c.id} className="rounded-2xl border border-violet/8 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">{c.name}</p>
                        <p className="num text-[11px] text-ink/45">{c.phone}{c.email ? ` · ${c.email}` : ""}</p>
                      </div>
                      <Badge tone={TIER_TONE[c.tier] || "neutral"}>{c.tier}</Badge>
                    </div>
                    <div className="mt-3 flex items-end justify-between">
                      <div>
                        <p className="text-[11px] text-ink/45">Poin terkumpul</p>
                        <p className="num display text-2xl font-semibold text-violet">{c.points.toLocaleString("id-ID")}</p>
                      </div>
                      <p className="num text-[11px] text-ink/45">≈ {formatIDR(c.points * 100)} nilai tukar</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card delay={2} coreClassName="p-5">
            <SectionTitle>Voucher</SectionTitle>
            {vouchers.length === 0 ? (
              <EmptyState title="Belum ada voucher" />
            ) : (
              <div className="thin-scroll -mx-2 overflow-x-auto px-2">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Kode</th>
                      <th>Nama</th>
                      <th>Pemilik</th>
                      <th className="text-right">Nilai</th>
                      <th>Status</th>
                      <th>Dibuat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vouchers.map((v) => (
                      <tr key={v.id}>
                        <td className="num font-semibold">{v.code}</td>
                        <td>{v.name}</td>
                        <td className="text-ink/55">{v.customerName}</td>
                        <td className="num text-right">{v.discountType === "PERCENT" ? `${v.value}%` : formatIDR(v.value)}</td>
                        <td>{v.isRedeemed ? <Badge tone="neutral">Sudah dipakai</Badge> : <Badge tone="mint">Tersedia</Badge>}</td>
                        <td className="num text-ink/45">{formatDate(v.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>

      <p className="flex items-center gap-2 px-1 text-[11px] text-ink/40">
        <Coin size={14} weight="light" /> Setiap Rp 10.000 transaksi yang dibayar menambah 1 poin. Tier naik otomatis: Silver 500, Gold 2.000, Platinum 5.000.
      </p>

      {toast && (
        <div role="status" className={`sheet-in fixed bottom-5 left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-lg ${toast.kind === "ok" ? "bg-violet text-white" : "bg-[#fbeceb] text-coral"}`}>
          {toast.kind === "ok" ? <CheckCircle size={15} weight="light" /> : <WarningCircle size={15} weight="light" />}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
