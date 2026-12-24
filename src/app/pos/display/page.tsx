"use client";

import { useEffect, useState } from "react";
import { formatIDR } from "@/lib/money";

type CartMsg = {
  type: "cart";
  branchName: string;
  tableName: string | null;
  items: { name: string; qty: number; price: number }[];
  subtotal: number;
  discountTotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
};
type PaidMsg = { type: "paid"; total: number; change: number; orderNo: string };

export default function CustomerDisplay() {
  const [cart, setCart] = useState<CartMsg | null>(null);
  const [paid, setPaid] = useState<PaidMsg | null>(null);

  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const ch = new BroadcastChannel("imbs_pos_display");
    ch.onmessage = (ev) => {
      const data = ev.data as CartMsg | PaidMsg;
      if (data.type === "cart") {
        setPaid(null);
        setCart(data);
      } else if (data.type === "paid") {
        setPaid(data);
      }
    };
    return () => ch.close();
  }, []);

  return (
    <main className="relative min-h-dvh overflow-hidden bg-[linear-gradient(160deg,#241d5a_0%,#342c76_55%,#342c75_100%)] px-6 py-8 text-white">
      <div className="pointer-events-none absolute -right-32 -top-32 h-[480px] w-[480px] rounded-full bg-sun/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -left-24 h-[420px] w-[420px] rounded-full bg-lavender/15 blur-3xl" />

      <div className="relative mx-auto flex min-h-[calc(100dvh-4rem)] max-w-4xl flex-col">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sun font-display text-xl font-semibold text-violet">i</span>
            <div>
              <p className="text-base font-semibold">{cart?.branchName || "IMBS"}</p>
              <p className="text-xs text-lavender/70">Layar pelanggan</p>
            </div>
          </div>
          {cart?.tableName && <span className="rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-lavender">{cart.tableName}</span>}
        </header>

        {paid ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <p className="text-sm text-lavender/80">Pembayaran berhasil</p>
            <p className="display num mt-3 text-6xl font-semibold text-sun">{formatIDR(paid.total)}</p>
            <p className="num mt-4 text-lg text-lavender">Kembalian {formatIDR(paid.change)}</p>
            <p className="mt-8 text-xs text-lavender/60">{paid.orderNo} · terima kasih</p>
          </div>
        ) : cart && cart.items.length > 0 ? (
          <div className="mt-10 grid flex-1 gap-8 lg:grid-cols-[1fr_320px]">
            <div className="thin-scroll max-h-[62dvh] space-y-3 overflow-y-auto pr-2">
              {cart.items.map((i, idx) => (
                <div key={idx} className="flex items-center justify-between gap-4 rounded-2xl bg-white/8 px-5 py-4 ring-1 ring-white/10">
                  <span className="text-lg font-medium">
                    <span className="text-sun">{i.qty}×</span> {i.name}
                  </span>
                  <span className="num text-lg text-lavender">{formatIDR(i.price * i.qty)}</span>
                </div>
              ))}
            </div>
            <aside className="self-end rounded-[28px] bg-white p-6 text-ink shadow-[0_40px_80px_-30px_rgba(0,0,0,0.5)]">
              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-ink/55">
                  <span>Subtotal</span>
                  <span className="num">{formatIDR(cart.subtotal)}</span>
                </div>
                {cart.discountTotal > 0 && (
                  <div className="flex justify-between text-olive">
                    <span>Diskon</span>
                    <span className="num">−{formatIDR(cart.discountTotal)}</span>
                  </div>
                )}
                {cart.serviceCharge > 0 && (
                  <div className="flex justify-between text-ink/55">
                    <span>Service</span>
                    <span className="num">{formatIDR(cart.serviceCharge)}</span>
                  </div>
                )}
                <div className="flex justify-between text-ink/55">
                  <span>PPN</span>
                  <span className="num">{formatIDR(cart.tax)}</span>
                </div>
              </div>
              <div className="mt-5 border-t border-violet/10 pt-4">
                <p className="text-xs font-semibold text-ink/45">Total tagihan</p>
                <p className="display num mt-1 text-4xl font-semibold text-violet">{formatIDR(cart.total)}</p>
              </div>
            </aside>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <h1 className="display text-5xl font-semibold text-white sm:text-6xl">Selamat menikmati.</h1>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-lavender/75">Pesanan Anda akan tampil di layar ini saat kasir mulai mencatat.</p>
          </div>
        )}
      </div>
    </main>
  );
}
