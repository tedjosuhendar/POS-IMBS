"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowClockwise, CheckCircle, CookingPot, Flame, BellRinging, Printer } from "@phosphor-icons/react";
import { CHANNELS, formatDate } from "@/lib/money";
import { buildTicketForTarget, PAPER_WIDTHS, TICKET_TITLES, targetItemLabel, type PaperWidth, type TicketTarget } from "@/lib/escpos";
import { pairUsbPrinter, sendEscPos, printerErrorMessage, hasUsbPrinter, savedPaperWidth, rememberPaperWidth } from "@/lib/escpos-web";
import { PageHeader, Badge, badgeTone } from "@/components/ui";

type KdsItem = { id: string; name: string; qty: number; notes: string | null; station: string; packageOptions: string[] };
type KdsOrder = {
  id: string;
  orderNo: string;
  channel: string;
  status: string;
  paymentStatus: string;
  tableName: string | null;
  customerName: string | null;
  notes: string | null;
  createdAt: string;
  items: KdsItem[];
};

const COLUMNS: { status: string; id: string; en: string; action?: { next: string; id: string; en: string }; tone: string }[] = [
  { status: "PENDING", id: "Antre", en: "Queued", action: { next: "PREPARING", id: "Mulai masak", en: "Start cooking" }, tone: "border-sun" },
  { status: "PREPARING", id: "Dimasak", en: "Cooking", action: { next: "READY", id: "Tandai siap", en: "Mark ready" }, tone: "border-lavender" },
  { status: "READY", id: "Siap diantar", en: "Ready to serve", action: { next: "COMPLETED", id: "Selesaikan", en: "Complete" }, tone: "border-mint" },
];

export default function KdsClient({ branch, initialOrders }: { branch: { id: string; name: string }; initialOrders: KdsOrder[] }) {
  const router = useRouter();
  const [lang, setLang] = useState<"id" | "en">("id");
  const [now, setNow] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printerMsg, setPrinterMsg] = useState<string | null>(null);
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(32);
  const [ticketTarget, setTicketTarget] = useState<TicketTarget>("CHECKER");

  useEffect(() => {
    setPaperWidth(savedPaperWidth());
  }, []);

  async function pairPrinter() {
    try {
      const name = await pairUsbPrinter();
      setPrinterMsg(`Printer ${name} siap dipakai`);
    } catch (e) {
      setPrinterMsg(printerErrorMessage(e));
    }
  }

  async function printTicket(o: KdsOrder) {
    setError(null);
    try {
      const bytes = buildTicketForTarget(
        {
          branchName: branch.name,
          orderNo: o.orderNo,
          channelText: CHANNELS[o.channel] || o.channel,
          tableName: o.tableName,
          customerName: o.customerName,
          createdAtText: formatDate(o.createdAt, true),
          items: o.items.map((i) => ({ name: i.name, qty: i.qty, notes: i.notes, options: i.packageOptions, station: i.station })),
          notes: o.notes,
        },
        ticketTarget,
        paperWidth
      );
      if (!bytes) {
        setPrinterMsg(`Tidak ada item ${targetItemLabel(ticketTarget)} pada ${o.orderNo}`);
        return;
      }
      if (!hasUsbPrinter()) await pairUsbPrinter();
      await sendEscPos(bytes);
      setPrinterMsg(`${TICKET_TITLES[ticketTarget]} ${o.orderNo} terkirim ke printer`);
    } catch (e) {
      setPrinterMsg(printerErrorMessage(e));
    }
  }

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    const r = setInterval(() => router.refresh(), 15000);
    return () => {
      clearInterval(t);
      clearInterval(r);
    };
  }, [router]);

  async function move(order: KdsOrder, next: string) {
    setBusyId(order.id);
    setError(null);
    const res = await fetch(`/api/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    const data = await res.json().catch(() => ({}));
    setBusyId(null);
    if (!res.ok) {
      setError(data.error || "Gagal memperbarui status");
      return;
    }
    router.refresh();
  }

  const t = (id: string, en: string) => (lang === "id" ? id : en);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Kitchen Display"
        description={`Antrean dapur ${branch.name}. Papan menyegarkan otomatis setiap 15 detik.`}
        actions={
          <>
            <button onClick={() => setLang(lang === "id" ? "en" : "id")} className="btn btn-ghost btn-sm">
              {lang === "id" ? "Bahasa: Indonesia" : "Language: English"}
            </button>
            <select
              aria-label="Lebar kertas printer"
              className="select !w-auto !py-1.5 !text-[11px]"
              value={paperWidth}
              onChange={(e) => {
                const w: PaperWidth = e.target.value === "48" ? 48 : 32;
                setPaperWidth(w);
                rememberPaperWidth(w);
              }}
            >
              {PAPER_WIDTHS.map((w) => (
                <option key={w.value} value={w.value}>{w.label}</option>
              ))}
            </select>
            <select
              aria-label="Jenis tiket"
              className="select !w-auto !py-1.5 !text-[11px]"
              value={ticketTarget}
              onChange={(e) => setTicketTarget(e.target.value as TicketTarget)}
            >
              <option value="CHECKER">Semua item (checker)</option>
              <option value="FOOD">Makanan (dapur)</option>
              <option value="DRINK">Minuman (bar)</option>
            </select>
            <button onClick={pairPrinter} className="btn btn-ghost btn-sm">
              <Printer size={14} weight="light" /> Hubungkan printer
            </button>
            <button onClick={() => router.refresh()} className="btn btn-soft btn-sm">
              <ArrowClockwise size={14} weight="light" /> Segarkan
            </button>
          </>
        }
      />

      {error && <p role="alert" className="rounded-2xl bg-[#fbeceb] px-4 py-3 text-xs font-medium text-coral">{error}</p>}
      {printerMsg && <p role="status" className="rounded-2xl bg-violet-soft/60 px-4 py-3 text-xs font-medium text-violet">{printerMsg}</p>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {COLUMNS.map((col) => {
          const list = initialOrders.filter((o) => o.status === col.status);
          return (
            <section key={col.status} className="rise bezel">
              <div className="bezel-core flex min-h-[60dvh] flex-col p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    {col.status === "PENDING" ? <BellRinging size={17} weight="light" /> : col.status === "PREPARING" ? <Flame size={17} weight="light" /> : <CheckCircle size={17} weight="light" />}
                    {t(col.id, col.en)}
                  </h2>
                  <span className="num rounded-full bg-violet-soft px-2.5 py-1 text-[11px] font-semibold text-violet">{list.length}</span>
                </div>

                <div className="thin-scroll flex-1 space-y-3 overflow-y-auto pr-0.5">
                  {list.length === 0 && <p className="rounded-2xl border border-dashed border-violet/15 px-4 py-8 text-center text-xs text-ink/40">{t("Tidak ada pesanan.", "No orders.")}</p>}
                  {list.map((o) => {
                    const mins = Math.max(0, Math.floor((now - new Date(o.createdAt).getTime()) / 60000));
                    return (
                      <article key={o.id} className="rounded-[20px] border border-violet/8 bg-white p-4 shadow-[0_18px_36px_-30px_rgba(28,23,69,0.5)]">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold">{o.orderNo}</p>
                            <p className="mt-0.5 text-[11px] text-ink/50">{o.tableName || CHANNELS[o.channel] || o.channel}{o.customerName ? ` · ${o.customerName}` : ""}</p>
                          </div>
                          <span className={`num rounded-full px-2.5 py-1 text-[11px] font-semibold ${mins >= 15 ? "bg-[#fbeceb] text-coral" : mins >= 8 ? "bg-sun/45 text-ink" : "bg-violet-soft text-violet"}`}>
                            {mins} {t("mnt", "min")}
                          </span>
                        </div>

                        <ul className="mt-3 space-y-2 border-t border-violet/8 pt-3">
                          {o.items.map((i) => (
                            <li key={i.id} className="text-[13px] leading-snug">
                              <span className="font-semibold text-violet">{i.qty}×</span> <span className="font-medium">{i.name}</span>
                              {i.packageOptions.length > 0 && <span className="mt-0.5 block text-[11px] text-ink/50">Isi: {i.packageOptions.join(", ")}</span>}
                              {i.notes && <span className="mt-0.5 block rounded-lg bg-sun/30 px-2 py-1 text-[11px] font-medium text-ink/75">{i.notes}</span>}
                            </li>
                          ))}
                        </ul>

                        {o.notes && <p className="mt-2 rounded-xl bg-violet-soft/60 px-2.5 py-1.5 text-[11px] text-ink/60">{o.notes}</p>}

                        <div className="mt-3 flex items-center justify-between gap-2">
                          <div className="flex gap-1.5">
                            <Badge tone={badgeTone(o.channel)}>{CHANNELS[o.channel] || o.channel}</Badge>
                            {o.paymentStatus === "UNPAID" && <Badge tone="coral">{t("Belum bayar", "Unpaid")}</Badge>}
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <button onClick={() => void printTicket(o)} className="btn btn-ghost btn-sm" title="Cetak tiket sesuai pilihan ke printer termal">
                              <Printer size={13} weight="light" /> Cetak tiket
                            </button>
                            {col.action && (
                              <button onClick={() => move(o, col.action!.next)} disabled={busyId === o.id} className={`btn btn-sm ${col.status === "READY" ? "btn-violet" : "btn-sun"}`}>
                                {busyId === o.id ? "…" : t(col.action.id, col.action.en)}
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <p className="flex items-center gap-2 px-1 text-[11px] text-ink/40">
        <CookingPot size={14} weight="light" /> Status pesanan mengalir: Antre → Dimasak → Siap → Selesai. Pesanan selesai otomatis membebaskan meja.
      </p>
    </div>
  );
}
