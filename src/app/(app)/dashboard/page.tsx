import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getBranchContext } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { formatIDR, formatDate, formatTime, CHANNELS, dateKey, toNum } from "@/lib/money";
import { Card, PageHeader, SectionTitle, Badge, badgeTone, EmptyState } from "@/components/ui";
import { PAYMENT_METHODS } from "@/lib/money";
import { can } from "@/lib/access";

export const dynamic = "force-dynamic";

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export default async function DashboardPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  const { active: branch, accessible: branches } = await getBranchContext(user);
  const may = { pos: can(user.role, "pos"), kds: can(user.role, "kds"), inventory: can(user.role, "inventory"), insights: can(user.role, "insights") };

  const now = new Date();
  const today = startOfDay(now);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const start7 = new Date(today);
  start7.setDate(start7.getDate() - 6);
  const start14 = new Date(today);
  start14.setDate(start14.getDate() - 13);

  const [todayOrders, yestAgg, series, branchAgg, topItems, channelAgg, balances, recent, kdsCount, unpaid, flagged, activeShift] = await Promise.all([
    prisma.order.findMany({
      where: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: today, lt: tomorrow } },
      select: { total: true, payments: { select: { method: true, amount: true } }, channel: true },
    }),
    prisma.order.aggregate({
      where: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: yesterday, lt: today } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.order.findMany({
      where: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: start14, lt: tomorrow } },
      select: { total: true, createdAt: true },
    }),
    prisma.order.groupBy({
      by: ["branchId"],
      where: { paymentStatus: "PAID", createdAt: { gte: today, lt: tomorrow } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.orderItem.groupBy({
      by: ["name"],
      where: { order: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: start7, lt: tomorrow } } },
      _sum: { qty: true, lineTotal: true },
      orderBy: { _sum: { lineTotal: "desc" } },
      take: 5,
    }),
    prisma.order.groupBy({
      by: ["channel"],
      where: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: start14, lt: tomorrow } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.stockBalance.findMany({ where: { branchId: branch.id }, include: { item: true } }),
    prisma.order.findMany({
      where: { branchId: branch.id },
      orderBy: { createdAt: "desc" },
      take: 7,
      include: { table: { select: { name: true } }, _count: { select: { items: true } } },
    }),
    prisma.order.count({ where: { branchId: branch.id, status: { in: ["PENDING", "PREPARING", "READY"] } } }),
    prisma.order.count({ where: { branchId: branch.id, paymentStatus: "UNPAID", status: { not: "CANCELLED" } } }),
    prisma.order.count({ where: { branchId: branch.id, fraudFlag: true, createdAt: { gte: today } } }),
    prisma.shift.findFirst({ where: { branchId: branch.id, status: "OPEN" }, include: { user: { select: { name: true } } } }),
  ]);

  const revenueToday = todayOrders.reduce((s, o) => s + toNum(o.total), 0);
  const revenueYest = toNum(yestAgg._sum.total);
  const delta = revenueYest > 0 ? ((revenueToday - revenueYest) / revenueYest) * 100 : null;
  const avgTicket = todayOrders.length > 0 ? revenueToday / todayOrders.length : 0;

  // Deret 14 hari
  const dayMap = new Map<string, number>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    dayMap.set(dateKey(d), 0);
  }
  for (const o of series) {
    const k = dateKey(o.createdAt);
    if (dayMap.has(k)) dayMap.set(k, (dayMap.get(k) || 0) + toNum(o.total));
  }
  const daySeries = [...dayMap.entries()].map(([key, value]) => ({ key, value }));
  const maxDay = Math.max(1, ...daySeries.map((d) => d.value));

  // Metode pembayaran hari ini (jumlah yang benar-benar diterapkan)
  const methodTotals = new Map<string, number>();
  for (const o of todayOrders) {
    let remaining = toNum(o.total);
    for (const p of o.payments) {
      const applied = Math.min(remaining, toNum(p.amount));
      methodTotals.set(p.method, (methodTotals.get(p.method) || 0) + applied);
      remaining -= applied;
    }
  }
  const methods = [...methodTotals.entries()].sort((a, b) => b[1] - a[1]);
  const methodTotal = methods.reduce((s, [, v]) => s + v, 0) || 1;

  const branchTotals = branches.map((b) => {
    const row = branchAgg.find((r) => r.branchId === b.id);
    return { id: b.id, name: b.name, total: toNum(row?._sum.total), count: row?._count._all || 0, active: b.id === branch.id };
  });
  const maxBranch = Math.max(1, ...branchTotals.map((b) => b.total));

  const channelRows = channelAgg
    .map((c) => ({ channel: c.channel, total: toNum(c._sum.total), count: c._count._all || 0 }))
    .sort((a, b) => b.total - a.total);
  const channelTotal = channelRows.reduce((s, c) => s + c.total, 0) || 1;

  const lowStock = balances
    .filter((b) => b.qty <= b.item.minStock)
    .map((b) => ({ id: b.id, name: b.item.name, unit: b.item.unit, qty: b.qty, min: b.item.minStock, ratio: b.qty / Math.max(1, b.item.minStock) }))
    .sort((a, b) => a.ratio - b.ratio)
    .slice(0, 5);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard"
        description={`Ringkasan ${branch.name} per ${formatDate(now)}. Angka penjualan dihitung dari transaksi yang sudah dibayar.`}
        actions={
          <>
            <Badge tone={activeShift ? "mint" : "coral"}>{activeShift ? `Shift buka · ${activeShift.user.name}` : "Shift tertutup"}</Badge>
            {may.pos && (
              <Link href="/pos" className="btn btn-sun btn-sm">
                Buka kasir
              </Link>
            )}
          </>
        }
      />

      {/* Baris 1: hero + perbandingan cabang & stok */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="rise xl:col-span-7" coreClassName="flex flex-col justify-between gap-6 p-6">
          <div>
            <p className="text-xs font-semibold text-ink/50">Penjualan hari ini</p>
            <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2">
              <p className="display num text-[clamp(2.6rem,5vw,4rem)] font-semibold leading-none text-violet">{formatIDR(revenueToday)}</p>
              {delta !== null && (
                <span className={`mb-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${delta >= 0 ? "bg-[#e2f2eb] text-mint" : "bg-[#fbeceb] text-coral"}`}>
                  {delta >= 0 ? "+" : ""}
                  {delta.toFixed(1).replace(".", ",")}% vs kemarin
                </span>
              )}
            </div>
            <div className="mt-5 flex flex-wrap gap-x-8 gap-y-3 text-sm">
              <div>
                <p className="text-[11px] text-ink/45">Transaksi</p>
                <p className="num mt-0.5 font-semibold">{todayOrders.length}</p>
              </div>
              <div>
                <p className="text-[11px] text-ink/45">Rata-rata per transaksi</p>
                <p className="num mt-0.5 font-semibold">{formatIDR(avgTicket)}</p>
              </div>
              <div>
                <p className="text-[11px] text-ink/45">Kemarin</p>
                <p className="num mt-0.5 font-semibold text-ink/60">{formatIDR(revenueYest)}</p>
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-[11px] text-ink/45">
              <span>Penjualan 14 hari terakhir</span>
              <span className="num">tertinggi {formatIDR(maxDay, true)}</span>
            </div>
            <div className="flex h-28 items-end gap-1.5" role="img" aria-label="Grafik batang penjualan 14 hari terakhir">
              {daySeries.map((d, i) => {
                const h = Math.max(3, (d.value / maxDay) * 100);
                const isToday = i === daySeries.length - 1;
                return (
                  <div key={d.key} className="group relative flex h-full flex-1 flex-col items-center justify-end gap-1.5" title={`${d.key}: ${formatIDR(d.value)}`}>
                    <div
                      className={`w-full rounded-full transition-all duration-700 ${isToday ? "bg-violet" : "bg-lavender/70 group-hover:bg-violet/60"}`}
                      style={{ height: `${h}%`, transitionTimingFunction: "cubic-bezier(0.32,0.72,0,1)" }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-1.5 flex justify-between text-[10px] text-ink/35">
              <span>{daySeries[0]?.key.slice(5)}</span>
              <span>Hari ini</span>
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-1 gap-4 xl:col-span-5">
          <Card delay={1}>
            <SectionTitle>Penjualan per cabang hari ini</SectionTitle>
            <div className="space-y-3">
              {branchTotals.map((b) => (
                <div key={b.id}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                    <span className={`font-medium ${b.active ? "text-violet" : "text-ink/65"}`}>
                      {b.name} {b.active ? "· cabang aktif" : ""}
                    </span>
                    <span className="num text-ink/55">{formatIDR(b.total)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-violet-soft">
                    <div className="h-full rounded-full bg-violet transition-all duration-700" style={{ width: `${Math.max(2, (b.total / maxBranch) * 100)}%`, transitionTimingFunction: "cubic-bezier(0.32,0.72,0,1)" }} />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card delay={2}>
            <SectionTitle aside={may.inventory ? <Link href="/inventory" className="inline-flex min-h-8 items-center text-[11px] font-semibold text-violet hover:underline">Kelola stok</Link> : undefined}>Stok menipis di {branch.name}</SectionTitle>
            {lowStock.length === 0 ? (
              <p className="text-xs text-ink/50">Semua bahan di atas stok minimum.</p>
            ) : (
              <ul className="divide-y divide-violet/6">
                {lowStock.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                    <span className="font-medium">{s.name}</span>
                    <span className="num text-right text-coral">
                      {s.qty.toLocaleString("id-ID")} {s.unit} <span className="text-ink/40">/ min {s.min.toLocaleString("id-ID")}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* Baris 2: top menu, pembayaran, kanal */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-5" delay={1}>
          <SectionTitle aside={<span className="text-[11px] text-ink/40">7 hari terakhir</span>}>Menu terlaris</SectionTitle>
          {topItems.length === 0 ? (
            <EmptyState title="Belum ada penjualan" description="Menu terlaris muncul setelah ada transaksi dibayar." />
          ) : (
            <ol className="space-y-3">
              {topItems.map((t, i) => (
                <li key={t.name} className="flex items-center gap-3">
                  <span className={`display flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${i === 0 ? "bg-sun text-ink" : "bg-violet-soft text-violet"}`}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium leading-snug">{t.name}</p>
                    <p className="num text-[11px] text-ink/45">{t._sum.qty || 0} terjual</p>
                  </div>
                  <span className="num text-sm font-semibold text-violet">{formatIDR(toNum(t._sum.lineTotal))}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card className="lg:col-span-3" delay={2}>
          <SectionTitle>Metode bayar</SectionTitle>
          {methods.length === 0 ? (
            <p className="text-xs text-ink/50">Belum ada pembayaran hari ini.</p>
          ) : (
            <ul className="space-y-3">
              {methods.map(([code, value]) => (
                <li key={code}>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-medium">{PAYMENT_METHODS.find((m) => m.code === code)?.label || code}</span>
                    <span className="num text-ink/55">{Math.round((value / methodTotal) * 100)}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-violet-soft">
                    <div className="h-full rounded-full bg-olive" style={{ width: `${(value / methodTotal) * 100}%` }} />
                  </div>
                  <p className="num mt-1 text-[11px] text-ink/45">{formatIDR(value)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-4" delay={3}>
          <SectionTitle aside={<span className="text-[11px] text-ink/40">14 hari</span>}>Kanal penjualan</SectionTitle>
          {channelRows.length === 0 ? (
            <p className="text-xs text-ink/50">Belum ada data kanal.</p>
          ) : (
            <div className="space-y-3">
              {channelRows.map((c) => (
                <div key={c.channel}>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="whitespace-nowrap font-medium">{CHANNELS[c.channel] || c.channel}</span>
                    <span className="num whitespace-nowrap text-ink/55">
                      {formatIDR(c.total, true)} · {Math.round((c.total / channelTotal) * 100)}%
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-violet-soft">
                    <div className={`h-full rounded-full ${c.channel === "DINE_IN" ? "bg-violet" : c.channel === "TAKEAWAY" ? "bg-lavender" : "bg-olive"}`} style={{ width: `${(c.total / channelTotal) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Baris 3: pesanan terbaru + operasional */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-8" delay={1} coreClassName="p-5">
          <SectionTitle aside={may.kds ? <Link href="/kds" className="inline-flex min-h-8 items-center text-[11px] font-semibold text-violet hover:underline">Buka dapur</Link> : undefined}>Pesanan terbaru</SectionTitle>
          {recent.length === 0 ? (
            <EmptyState title="Belum ada pesanan" description="Pesanan dari kasir, QR, atau kiosk akan tampil di sini." />
          ) : (
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Pesanan</th>
                    <th>Waktu</th>
                    <th>Meja / Kanal</th>
                    <th>Item</th>
                    <th className="text-right">Total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((o) => (
                    <tr key={o.id}>
                      <td className="whitespace-nowrap font-semibold">{o.orderNo}</td>
                      <td className="num whitespace-nowrap text-ink/55">{formatTime(o.createdAt)}</td>
                      <td className="whitespace-nowrap text-ink/65">{o.table?.name || CHANNELS[o.channel] || o.channel}</td>
                      <td className="num text-ink/55">{o._count.items}</td>
                      <td className="num whitespace-nowrap text-right font-semibold">{formatIDR(toNum(o.total))}</td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={badgeTone(o.status)}>{o.status === "PENDING" ? "Antre" : o.status === "PREPARING" ? "Dimasak" : o.status === "READY" ? "Siap" : o.status === "COMPLETED" ? "Selesai" : "Batal"}</Badge>
                          {o.paymentStatus === "UNPAID" && <Badge tone="coral">Belum bayar</Badge>}
                          {o.fraudFlag && <Badge tone="coral">Perlu cek</Badge>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="xl:col-span-4" delay={2}>
          <SectionTitle>Operasional hari ini</SectionTitle>
          <dl className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink/55">Antrean dapur</dt>
              <dd className="num font-semibold">{kdsCount} pesanan</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink/55">Tagihan belum dibayar</dt>
              <dd className="num font-semibold">{unpaid} tagihan</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink/55">Transaksi perlu dicek (fraud)</dt>
              <dd className={`num font-semibold ${flagged > 0 ? "text-coral" : ""}`}>{flagged} transaksi</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink/55">Shift aktif</dt>
              <dd className="font-semibold">{activeShift ? activeShift.user.name : "Belum dibuka"}</dd>
            </div>
          </dl>
          {(may.kds || may.insights) && (
            <div className="mt-5 flex flex-wrap gap-2">
              {may.kds && (
                <Link href="/kds" className="btn btn-soft btn-sm">Kitchen Display</Link>
              )}
              {may.insights && (
                <Link href="/insights" className="btn btn-soft btn-sm">Rekomendasi OLIN</Link>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
