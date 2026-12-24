"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Coffee,
  Leaf,
  Martini,
  BowlFood,
  Flame,
  Cookie,
  Package,
  Plus,
  Minus,
  Trash,
  X,
  CheckCircle,
  Sparkle,
  ArrowRight,
} from "@phosphor-icons/react";
import { formatIDR } from "@/lib/money";

type Opt = { menuItemId: string; name: string; extraPrice: number };
type Group = { id: string; name: string; minSelect: number; maxSelect: number; options: Opt[] };
type Item = { id: string; name: string; description: string | null; price: number; icon: string; color: string; isPackage: boolean; packageGroups: Group[] };
type Category = { id: string; name: string; items: Item[] };
type Line = { key: string; item: Item; qty: number; optionIds: string[]; optionNames: string[] };

const ICONS: Record<string, React.ComponentType<{ size?: number; weight?: "light"; className?: string }>> = {
  coffee: Coffee,
  leaf: Leaf,
  cup: Martini,
  bowl: BowlFood,
  flame: Flame,
  cookie: Cookie,
  package: Package,
};

export default function SelfOrderClient({
  mode,
  branch,
  table,
  catalog,
  gateway,
}: {
  mode: "QR" | "KIOSK";
  branch: { id: string; name: string; taxRate: number; serviceRate: number };
  table: { id: string; name: string } | null;
  catalog: Category[];
  gateway?: { enabled: boolean; mode: string; banks: string[] };
}) {
  const [cart, setCart] = useState<Line[]>([]);
  const [categoryId, setCategoryId] = useState("ALL");
  const [customerName, setCustomerName] = useState("");
  const [orderType, setOrderType] = useState<"DINE_IN" | "TAKEAWAY">(mode === "QR" && table ? "DINE_IN" : "TAKEAWAY");
  const [packItem, setPackItem] = useState<Item | null>(null);
  const [packSel, setPackSel] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; orderNo: string; total: number; payToken: string } | null>(null);
  const [payMethod, setPayMethod] = useState("QRIS");
  const [payBank, setPayBank] = useState(gateway?.banks?.[0] || "bca");
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [paidNow, setPaidNow] = useState(false);
  const [payment, setPayment] = useState<{ id: string; method: string; status: string; qrUrl: string | null; deeplinkUrl?: string | null; vaNumber: string | null; bank: string | null } | null>(null);

  async function startSelfPay() {
    if (!done) return;
    setPaying(true);
    setPayError(null);
    try {
      const res = await fetch(`/api/public/orders/${done.id}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: done.payToken, method: payMethod, bank: payMethod === "VA" ? payBank : undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPayError(data.error || "Gagal membuat pembayaran");
        return;
      }
      if (data.paid) {
        setPaidNow(true);
        return;
      }
      setPayment(data.payment as typeof payment);
    } catch {
      setPayError("Tidak dapat terhubung ke server. Coba lagi.");
    } finally {
      setPaying(false);
    }
  }

  useEffect(() => {
    if (!done || paidNow || !payment) return;
    const orderId = done.id;
    const token = done.payToken;
    const check = async () => {
      try {
        const res = await fetch(`/api/public/orders/${orderId}/status?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.paid) setPaidNow(true);
        else if (res.ok && data.payment) setPayment(data.payment);
      } catch {
        /* coba lagi di interval berikutnya */
      }
    };
    const t = setInterval(() => void check(), 3000);
    return () => clearInterval(t);
  }, [done, paidNow, payment]);

  // Saran AI upselling sederhana berbasis kategori keranjang
  const suggestion = useMemo<Item | null>(() => {
    const all = catalog.flatMap((c) => c.items);
    const inCart = new Set(cart.map((l) => l.item.id));
    const hasDrink = cart.some((l) => ["coffee", "leaf", "cup"].includes(l.item.icon));
    const hasFood = cart.some((l) => ["bowl", "flame"].includes(l.item.icon));
    const hasSnack = cart.some((l) => l.item.icon === "cookie" || l.item.name.toLowerCase().includes("kentang"));
    if (cart.length === 0) return null;
    if (hasDrink && !hasSnack) {
      const snack = all.find((i) => !i.isPackage && (i.icon === "cookie" || i.name.toLowerCase().includes("kentang")) && !inCart.has(i.id));
      if (snack) return snack;
    }
    if (hasFood && !hasDrink) {
      const drink = all.find((i) => ["coffee", "leaf", "cup"].includes(i.icon) && !inCart.has(i.id));
      if (drink) return drink;
    }
    if (!hasFood && !hasSnack) {
      const main = all.find((i) => ["bowl", "flame"].includes(i.icon) && !inCart.has(i.id));
      if (main) return main;
    }
    return null;
  }, [cart, catalog]);

  const totals = useMemo(() => {
    const subtotal = cart.reduce((s, l) => s + l.item.price * l.qty, 0);
    const serviceCharge = orderType === "DINE_IN" ? Math.round((subtotal * branch.serviceRate) / 100) : 0;
    const tax = Math.round((subtotal + serviceCharge) * (branch.taxRate / 100));
    return { subtotal, serviceCharge, tax, total: Math.round(subtotal + serviceCharge + tax) };
  }, [cart, orderType, branch]);

  function addItem(item: Item, optionIds: string[] = [], optionNames: string[] = []) {
    const key = `${item.id}|${[...optionIds].sort().join(",")}`;
    setCart((prev) =>
      prev.find((l) => l.key === key)
        ? prev.map((l) => (l.key === key ? { ...l, qty: Math.min(20, l.qty + 1) } : l))
        : [...prev, { key, item, qty: 1, optionIds, optionNames }]
    );
  }

  function onPick(item: Item) {
    if (item.isPackage && item.packageGroups.length > 0) {
      const init: Record<string, string[]> = {};
      for (const g of item.packageGroups) init[g.id] = g.options.slice(0, g.minSelect).map((o) => o.menuItemId);
      setPackSel(init);
      setPackItem(item);
    } else addItem(item);
  }

  async function submit() {
    if (cart.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/public/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: branch.id,
          tableId: mode === "QR" && table ? table.id : null,
          channel: mode,
          orderType: mode === "QR" ? "DINE_IN" : orderType,
          customerName: customerName.trim() || undefined,
          items: cart.map((l) => ({ menuItemId: l.item.id, qty: l.qty, packageOptionIds: l.optionIds })),
          idempotencyKey: `${mode}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Pesanan gagal dikirim");
        return;
      }
      setPayment(null);
      setPaidNow(false);
      setPayError(null);
      setDone({ id: data.order.id, orderNo: data.order.orderNo, total: data.order.total, payToken: data.order.payToken });
      setCart([]);
    } catch {
      setError("Tidak dapat terhubung ke server. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const methods = gateway?.enabled ? ["QRIS", "VA", "GOPAY", "SHOPEEPAY"] : ["QRIS", "VA"];
    return (
      <main className="grid min-h-dvh place-items-center bg-[linear-gradient(160deg,#241d5a_0%,#342c76_55%,#342c75_100%)] px-5 py-10 text-white">
        <div className="sheet-in w-full max-w-md rounded-[32px] bg-white p-6 text-center text-ink shadow-[0_40px_80px_-30px_rgba(0,0,0,0.5)] sm:p-8">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#e2f2eb] text-mint">
            <CheckCircle size={30} weight="light" />
          </span>
          <h1 className="display mt-4 text-2xl font-semibold">
            {paidNow ? "Pembayaran berhasil" : mode === "QR" ? "Pesanan terkirim ke dapur" : "Pesanan tercatat"}
          </h1>
          <p className="mt-2 text-sm text-ink/55">
            Nomor pesanan <span className="font-semibold text-violet">{done.orderNo}</span> · total <span className="num font-semibold">{formatIDR(done.total)}</span>
          </p>

          {paidNow ? (
            <p className="mt-4 rounded-2xl bg-[#e2f2eb] px-4 py-3 text-xs leading-relaxed text-mint">Pembayaran diterima. Tunjukkan nomor pesanan ini ke kasir atau pramusaji.</p>
          ) : payment ? (
            <div className="mt-4 rounded-2xl bg-violet-soft/50 p-4 text-xs text-ink/70">
              {payment.qrUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={payment.qrUrl} alt={`QR pembayaran ${done.orderNo}`} className="mx-auto h-56 w-56 rounded-2xl bg-white object-contain p-2" />
              )}
              {payment.vaNumber && (
                <p className="num mt-2 text-lg font-semibold tracking-wide text-violet">{payment.vaNumber}</p>
              )}
              {payment.vaNumber && <p className="mt-1 text-[11px] text-ink/55">Transfer tepat {formatIDR(done.total)} ke VA {payment.bank?.toUpperCase() || ""}.</p>}
              {payment.deeplinkUrl && (
                <a href={payment.deeplinkUrl} target="_blank" rel="noreferrer" className="btn btn-sun mt-2 w-full">
                  Buka aplikasi pembayaran
                </a>
              )}
              <p className="mt-3 flex items-center justify-center gap-2 text-[11px] font-semibold text-olive">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-olive" aria-hidden /> Menunggu pembayaran Anda…
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3 text-left">
              <p className="rounded-2xl bg-violet-soft/60 px-4 py-3 text-xs leading-relaxed text-ink/65">
                Bayar sekarang tanpa ke kasir, atau bayar di kasir dengan menunjukkan nomor pesanan.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {methods.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => { setPayMethod(m); setPayError(null); }}
                    className={`rounded-2xl border px-3 py-2.5 text-xs font-semibold transition-colors ${payMethod === m ? "border-violet bg-violet text-white" : "border-violet/15 text-ink/70"}`}
                  >
                    {m === "QRIS" ? "QRIS" : m === "VA" ? "Virtual Account" : m === "GOPAY" ? "GoPay" : "ShopeePay"}
                  </button>
                ))}
              </div>
              {payMethod === "VA" && (
                <label className="block">
                  <span className="field-label">Bank virtual account</span>
                  <select className="select !py-2 !text-xs" value={payBank} onChange={(e) => setPayBank(e.target.value)}>
                    {(gateway?.banks || ["bca", "bni", "bri", "permata"]).map((b) => (
                      <option key={b} value={b}>{b.toUpperCase()}</option>
                    ))}
                  </select>
                </label>
              )}
              {payError && <p role="alert" className="rounded-xl bg-[#fbeceb] px-3 py-2 text-xs font-medium text-coral">{payError}</p>}
              <button onClick={startSelfPay} disabled={paying} className="btn btn-sun btn-lg w-full">
                {paying ? "Menyiapkan pembayaran…" : "Bayar sekarang"}
              </button>
              {!gateway?.enabled && <p className="text-center text-[10px] text-ink/45">Mode simulasi: pembayaran langsung dianggap lunas.</p>}
            </div>
          )}

          <button
            onClick={() => { setDone(null); setPayment(null); setPaidNow(false); setPayError(null); }}
            className="btn btn-ghost mt-4 w-full"
          >
            Pesan lagi
          </button>
        </div>
      </main>
    );
  }

  const filtered = catalog.filter((c) => categoryId === "ALL" || c.id === categoryId);

  return (
    <main className="min-h-dvh bg-canvas">
      {/* Header */}
      <header className="relative overflow-hidden bg-[linear-gradient(160deg,#241d5a_0%,#342c76_55%,#342c75_100%)] px-5 pb-8 pt-6 text-white sm:px-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-sun/20 blur-3xl" />
        <div className="relative mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sun font-display text-xl font-semibold text-violet">i</span>
            <div>
              <p className="text-sm font-semibold">{branch.name}</p>
              <p className="text-[11px] text-lavender/75">{mode === "QR" ? `Meja ${table?.name || ""} · pesan mandiri` : "Kiosk pesan mandiri"}</p>
            </div>
          </div>
          <span className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-lavender">{mode === "QR" ? "QR Order" : "Self Kiosk"}</span>
        </div>
        <div className="relative mx-auto mt-7 max-w-6xl">
          <h1 className="display max-w-xl text-[clamp(1.8rem,4vw,2.8rem)] font-semibold">{mode === "QR" ? "Pilih menu favoritmu, langsung dari meja." : "Sentuh menu, bayar di kasir."}</h1>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-5 px-4 pb-32 pt-5 sm:px-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          {mode === "KIOSK" && (
            <div className="flex flex-wrap items-center gap-2">
              {(["TAKEAWAY", "DINE_IN"] as const).map((t) => (
                <button key={t} onClick={() => setOrderType(t)} className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${orderType === t ? "bg-violet text-white" : "bg-white text-ink/60"}`}>
                  {t === "TAKEAWAY" ? "Bawa pulang" : "Makan di tempat"}
                </button>
              ))}
            </div>
          )}

          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            <button onClick={() => setCategoryId("ALL")} className={`shrink-0 rounded-full px-4 py-2 text-xs font-semibold transition-colors ${categoryId === "ALL" ? "bg-violet text-white" : "bg-white text-ink/60"}`}>
              Semua
            </button>
            {catalog.map((c) => (
              <button key={c.id} onClick={() => setCategoryId(c.id)} className={`shrink-0 rounded-full px-4 py-2 text-xs font-semibold transition-colors ${categoryId === c.id ? "bg-violet text-white" : "bg-white text-ink/60"}`}>
                {c.name}
              </button>
            ))}
          </div>

          {filtered.map((c) => (
            <section key={c.id}>
              <h2 className="mb-2.5 px-1 text-sm font-semibold text-ink/70">{c.name}</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {c.items.map((item) => {
                  const Icon = ICONS[item.icon] || BowlFood;
                  return (
                    <button
                      key={item.id}
                      onClick={() => onPick(item)}
                      className="group flex flex-col rounded-[24px] border border-violet/8 bg-white p-4 text-left transition-all duration-500 hover:-translate-y-0.5 hover:border-violet/25 hover:shadow-[0_20px_40px_-28px_rgba(28,23,69,0.55)] active:scale-[0.97]"
                      style={{ transitionTimingFunction: "cubic-bezier(0.32,0.72,0,1)" }}
                    >
                      <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl" style={{ background: `${item.color}22`, color: item.color === "#E5D915" ? "#7F764D" : item.color }}>
                        <Icon size={22} weight="light" />
                      </span>
                      <span className="text-sm font-semibold leading-snug">{item.name}</span>
                      <span className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink/45">{item.description}</span>
                      <span className="mt-3 flex items-center justify-between">
                        <span className="num text-sm font-semibold text-violet">{formatIDR(item.price)}</span>
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet transition-colors group-hover:bg-violet group-hover:text-white">
                          <Plus size={14} weight="bold" />
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        {/* Keranjang */}
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <div className="bezel">
            <div className="bezel-core flex max-h-[78dvh] flex-col p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">Pesananmu</h2>
                {cart.length > 0 && (
                  <button onClick={() => setCart([])} className="inline-flex items-center gap-1 text-[11px] font-semibold text-coral">
                    <Trash size={13} weight="light" /> Kosongkan
                  </button>
                )}
              </div>

              <div className="thin-scroll flex-1 space-y-2 overflow-y-auto">
                {cart.length === 0 && <p className="rounded-2xl border border-dashed border-violet/15 px-4 py-8 text-center text-xs text-ink/45">Belum ada item. Tekan menu untuk menambah.</p>}
                {cart.map((l) => (
                  <div key={l.key} className="flex items-start gap-2 rounded-2xl bg-violet-soft/60 p-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold">{l.item.name}</p>
                      {l.optionNames.length > 0 && <p className="text-[10px] text-ink/50">{l.optionNames.join(", ")}</p>}
                      <p className="num mt-0.5 text-[11px] text-violet/80">{formatIDR(l.item.price)}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button aria-label="Kurangi" onClick={() => setCart((prev) => prev.map((x) => (x.key === l.key ? { ...x, qty: x.qty - 1 } : x)).filter((x) => x.qty > 0))} className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-violet ring-1 ring-violet/10">
                        <Minus size={12} weight="bold" />
                      </button>
                      <span className="num w-5 text-center text-xs font-semibold">{l.qty}</span>
                      <button aria-label="Tambah" onClick={() => addItem(l.item, l.optionIds, l.optionNames)} className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-violet ring-1 ring-violet/10">
                        <Plus size={12} weight="bold" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {suggestion && (
                <div className="mt-3 flex items-center gap-2.5 rounded-2xl bg-sun/35 p-2.5">
                  <Sparkle size={16} weight="light" className="shrink-0 text-olive" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-semibold text-olive">Cocok ditambah</p>
                    <p className="truncate text-xs font-semibold">{suggestion.name}</p>
                  </div>
                  <button onClick={() => onPick(suggestion)} className="btn btn-sun btn-sm shrink-0">
                    + {formatIDR(suggestion.price).replace("Rp ", "")}
                  </button>
                </div>
              )}

              <div className="mt-3">
                <label className="field-label" htmlFor="so-name">
                  Nama pemesan (opsional)
                </label>
                <input id="so-name" className="input !py-2 !text-xs" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Contoh: Nadia" />
              </div>

              <div className="mt-3 space-y-1 rounded-2xl bg-violet-soft/50 p-3 text-xs">
                <div className="flex justify-between text-ink/55">
                  <span>Subtotal</span>
                  <span className="num">{formatIDR(totals.subtotal)}</span>
                </div>
                {orderType === "DINE_IN" && (
                  <div className="flex justify-between text-ink/55">
                    <span>Service {branch.serviceRate}%</span>
                    <span className="num">{formatIDR(totals.serviceCharge)}</span>
                  </div>
                )}
                <div className="flex justify-between text-ink/55">
                  <span>PPN {branch.taxRate}%</span>
                  <span className="num">{formatIDR(totals.tax)}</span>
                </div>
                <div className="flex items-baseline justify-between border-t border-violet/10 pt-1.5">
                  <span className="font-semibold">Total</span>
                  <span className="num display text-xl font-semibold text-violet">{formatIDR(totals.total)}</span>
                </div>
              </div>

              {error && (
                <p role="alert" className="mt-3 rounded-xl bg-[#fbeceb] px-3 py-2 text-xs font-medium text-coral">
                  {error}
                </p>
              )}

              <button onClick={submit} disabled={busy || cart.length === 0} className="btn btn-sun btn-lg group mt-3 w-full">
                {busy ? "Mengirim…" : mode === "QR" ? "Kirim pesanan" : "Pesan sekarang"}
                <span className="icon-pill bg-violet/10">
                  <ArrowRight size={15} weight="bold" />
                </span>
              </button>
            </div>
          </div>
        </aside>
      </div>

      {packItem && (
        <div className="fixed inset-0 z-[65] flex items-end justify-center p-3 sm:items-center">
          <div className="absolute inset-0 bg-ink/45 backdrop-blur-md" onClick={() => setPackItem(null)} />
          <div className="sheet-in relative max-h-[90dvh] w-full overflow-y-auto rounded-[28px] bg-white p-5 shadow-[0_40px_80px_-30px_rgba(28,23,69,0.6)] sm:max-w-md">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="display text-xl font-semibold">{packItem.name}</h3>
                <p className="mt-1 text-xs text-ink/50">{formatIDR(packItem.price)} · pilih isi paket</p>
              </div>
              <button aria-label="Tutup" onClick={() => setPackItem(null)} className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-soft text-violet">
                <X size={15} weight="bold" />
              </button>
            </div>
            <div className="space-y-4">
              {packItem.packageGroups.map((g) => (
                <fieldset key={g.id}>
                  <legend className="mb-2 text-xs font-semibold text-ink/70">{g.name}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {g.options.map((o) => {
                      const active = (packSel[g.id] || []).includes(o.menuItemId);
                      return (
                        <button
                          key={o.menuItemId}
                          type="button"
                          onClick={() =>
                            setPackSel((prev) => {
                              const cur = prev[g.id] || [];
                              if (cur.includes(o.menuItemId)) {
                                if (cur.length <= g.minSelect) return prev;
                                return { ...prev, [g.id]: cur.filter((x) => x !== o.menuItemId) };
                              }
                              if (cur.length >= g.maxSelect) {
                                if (g.maxSelect === 1) return { ...prev, [g.id]: [o.menuItemId] };
                                return prev;
                              }
                              return { ...prev, [g.id]: [...cur, o.menuItemId] };
                            })
                          }
                          className={`rounded-2xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors ${active ? "border-violet bg-violet text-white" : "border-violet/12 text-ink hover:border-violet/40"}`}
                        >
                          {o.name}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
              <button
                onClick={() => {
                  const ids: string[] = [];
                  const names: string[] = [];
                  for (const g of packItem.packageGroups) {
                    for (const oid of packSel[g.id] || []) {
                      const opt = g.options.find((o) => o.menuItemId === oid);
                      if (opt) {
                        ids.push(opt.menuItemId);
                        names.push(opt.name);
                      }
                    }
                  }
                  addItem(packItem, ids, names);
                  setPackItem(null);
                }}
                className="btn btn-sun btn-lg w-full"
              >
                Tambah ke pesanan
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
