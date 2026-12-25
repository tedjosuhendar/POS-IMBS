import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getActiveBranch } from "@/lib/branch";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { formatIDR, formatDate, dateKey, toNum } from "@/lib/money";
import { startOfDayWib, hourWib, weekdayWib } from "@/lib/time";
import { computeMenuMargins } from "@/lib/reporting";
import { Badge, Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

const DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

function startOfDay(d: Date) {
  return startOfDayWib(dateKey(d));
}

export default async function InsightsPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "insights")) redirect("/dashboard");
  const branch = await getActiveBranch(user);

  const now = new Date();
  const today = startOfDay(now);
  const start30 = new Date(today);
  start30.setDate(start30.getDate() - 29);

  const [orders30, weekItems, balances, flagged, unpaidCount] = await Promise.all([
    prisma.order.findMany({
      where: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: start30 } },
      select: { id: true, total: true, createdAt: true, items: { select: { name: true } } },
    }),
    prisma.orderItem.groupBy({
      by: ["name"],
      where: { order: { branchId: branch.id, paymentStatus: "PAID", createdAt: { gte: new Date(today.getTime() - 6 * 86400000) } } },
      _sum: { qty: true, lineTotal: true },
      orderBy: { _sum: { lineTotal: "desc" } },
      take: 6,
    }),
    prisma.stockBalance.findMany({ where: { branchId: branch.id }, include: { item: true } }),
    prisma.order.findMany({
      where: { branchId: branch.id, fraudFlag: true, createdAt: { gte: new Date(today.getTime() - 6 * 86400000) } },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { user: { select: { name: true } } },
    }),
    prisma.order.count({ where: { branchId: branch.id, paymentStatus: "UNPAID", status: { not: "CANCELLED" } } }),
  ]);

  // Penjualan harian 28 hari
  const daily = new Map<string, number>();
  for (let i = 27; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    daily.set(dateKey(d), 0);
  }
  for (const o of orders30) {
    const k = dateKey(o.createdAt);
    if (daily.has(k)) daily.set(k, (daily.get(k) || 0) + toNum(o.total));
  }

  const last7: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    last7.push(daily.get(dateKey(d)) || 0);
  }
  const avg7 = last7.reduce((s, v) => s + v, 0) / 7;

  // Faktor hari dalam minggu dari 28 hari
  const weekdaySums = new Map<number, { sum: number; n: number }>();
  for (const [key, value] of daily) {
    const wd = new Date(`${key}T00:00:00`).getDay();
    const cur = weekdaySums.get(wd) || { sum: 0, n: 0 };
    cur.sum += value;
    cur.n += 1;
    weekdaySums.set(wd, cur);
  }
  const overallDailyAvg = [...daily.values()].reduce((s, v) => s + v, 0) / Math.max(1, daily.size);

  const forecast = [1, 2, 3].map((offset) => {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    const wd = weekdayWib(d);
    const ws = weekdaySums.get(wd);
    const factor = ws && overallDailyAvg > 0 ? Math.min(1.25, Math.max(0.75, ws.sum / ws.n / overallDailyAvg)) : 1;
    const value = Math.round((avg7 * factor) / 1000) * 1000;
    return { date: d, dayName: DAY_NAMES[wd], value };
  });

  // Jam ramai 14 hari
  const hours = new Array(24).fill(0) as number[];
  const start14 = new Date(today);
  start14.setDate(start14.getDate() - 13);
  for (const o of orders30) {
    if (o.createdAt >= start14) hours[hourWib(o.createdAt)] += 1;
  }
  const hourRows: { hour: number; count: number }[] = [];
  for (let h = 8; h <= 21; h++) hourRows.push({ hour: h, count: hours[h] });
  const maxHour = Math.max(1, ...hourRows.map((h) => h.count));
  const peak = [...hourRows].sort((a, b) => b.count - a.count).slice(0, 2).filter((h) => h.count > 0);

  // Pasangan menu (market basket sederhana)
  const pairCount = new Map<string, number>();
  for (const o of orders30) {
    const names = [...new Set(o.items.map((i) => i.name))].sort();
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const key = `${names[i]} + ${names[j]}`;
        pairCount.set(key, (pairCount.get(key) || 0) + 1);
      }
    }
  }
  const topPairs = [...pairCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

  const lowStock = balances
    .filter((b) => b.qty <= b.item.minStock)
    .map((b) => ({ name: b.item.name, unit: b.item.unit, qty: Math.max(0, b.qty), min: b.item.minStock, suggest: Math.max(0, Math.ceil(b.item.minStock * 2 - b.qty)) }))
    .sort((a, b) => a.qty / Math.max(1, a.min) - b.qty / Math.max(1, b.min))
    .slice(0, 4);

  const margins = await computeMenuMargins(prisma, branch.id);

  const tomorrow = forecast[0];
  const recommendations: { title: string; detail: string; tone: "violet" | "olive" | "sun" }[] = [];
  if (avg7 > 0) {
    recommendations.push({
      tone: "violet",
      title: `Siapkan stok untuk ${tomorrow.dayName}, ${formatDate(tomorrow.date)}`,
      detail: `Prediksi penjualan ${formatIDR(tomorrow.value)} (rata-rata 7 hari ${formatIDR(avg7)}). Naikkan persiapan bahan utama 10–15% pada pagi hari.`,
    });
  }
  if (peak.length > 0) {
    recommendations.push({
      tone: "sun",
      title: `Jam ramai sekitar pukul ${peak.map((p) => `${String(p.hour).padStart(2, "0")}:00`).join(" dan ")}`,
      detail: `Tercatat ${peak[0].count} transaksi pada jam tersibuk dalam 14 hari terakhir. Jadwalkan kasir dan pramusaji tambahan 30 menit sebelumnya.`,
    });
  }
  if (topPairs.length > 0) {
    recommendations.push({
      tone: "olive",
      title: `Bundling ${topPairs[0][0]}`,
      detail: `Kedua menu ini sering dibeli bersama (${topPairs[0][1]} kali dalam 30 hari). Buat paket hemat atau tawarkan upsell di kasir dan kiosk.`,
    });
  }
  if (lowStock.length > 0) {
    recommendations.push({
      tone: "olive",
      title: `Buat PO untuk ${lowStock[0].name}`,
      detail: `Sisa ${lowStock[0].qty} ${lowStock[0].unit} dari batas minimum ${lowStock[0].min}. Saran pembelian minimal ${lowStock[0].suggest} ${lowStock[0].unit}.`,
    });
  }
  if (flagged.length > 0) {
    recommendations.push({
      tone: "sun",
      title: `${flagged.length} transaksi ditandai risiko fraud`,
      detail: "Periksa diskon manual besar dan kembalian tunai tidak wajar di halaman ini. Hubungi admin POS bila perlu.",
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader title="OLIN" description={`Prediksi penjualan harian dan rekomendasi strategi untuk ${branch.name}, dihitung dari riwayat transaksi 30 hari terakhir.`} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <Card className="xl:col-span-5">
          <SectionTitle aside={<span className="text-[11px] text-ink/40">rata-rata 7 hari {formatIDR(avg7, true)}</span>}>Perkiraan penjualan 3 hari</SectionTitle>
          <div className="space-y-3">
            {forecast.map((f, i) => (
              <div key={f.date.toISOString()} className={`flex items-center justify-between rounded-2xl px-4 py-3.5 ${i === 0 ? "bg-violet text-white" : "bg-violet-soft/55"}`}>
                <div>
                  <p className={`text-sm font-semibold ${i === 0 ? "text-white" : "text-ink"}`}>{f.dayName}</p>
                  <p className={`num text-[11px] ${i === 0 ? "text-lavender" : "text-ink/45"}`}>{formatDate(f.date)}</p>
                </div>
                <p className={`num display text-2xl font-semibold ${i === 0 ? "text-sun" : "text-violet"}`}>{formatIDR(f.value)}</p>
              </div>
            ))}
          </div>
          {avg7 === 0 && <p className="mt-3 text-[11px] text-ink/45">Belum cukup data penjualan untuk prediksi yang baik.</p>}
        </Card>

        <Card className="xl:col-span-4" delay={1}>
          <SectionTitle>Rekomendasi OLIN</SectionTitle>
          {recommendations.length === 0 ? (
            <EmptyState title="Belum ada rekomendasi" description="Rekomendasi muncul setelah ada transaksi dan stok tercatat." />
          ) : (
            <ul className="space-y-3">
              {recommendations.map((r, i) => (
                <li key={i} className="rounded-2xl bg-violet-soft/45 p-3.5">
                  <div className="flex items-start gap-2.5">
                    <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${r.tone === "violet" ? "bg-violet" : r.tone === "sun" ? "bg-olive" : "bg-lavender"}`} />
                    <div>
                      <p className="text-xs font-semibold">{r.title}</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-ink/55">{r.detail}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-2 xl:col-span-3" delay={2}>
          <SectionTitle aside={<span className="text-[11px] text-ink/40">14 hari</span>}>Sebaran jam ramai</SectionTitle>
          <div className="flex h-40 items-end gap-1" role="img" aria-label="Grafik jumlah transaksi per jam">
            {hourRows.map((h) => (
              <div key={h.hour} className="group relative flex h-full flex-1 items-end" title={`${String(h.hour).padStart(2, "0")}:00 — ${h.count} transaksi`}>
                <div className={`w-full rounded-full ${h.count === maxHour && h.count > 0 ? "bg-violet" : "bg-lavender/70"}`} style={{ height: `${Math.max(4, (h.count / maxHour) * 100)}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[10px] text-ink/40">
            <span>08:00</span>
            <span>21:00</span>
          </div>
          {unpaidCount > 0 && <p className="mt-3 rounded-xl bg-sun/30 px-3 py-2 text-[11px] text-ink/65">{unpaidCount} tagihan belum dibayar. Follow up sebelum tutup shift.</p>}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <Card className="xl:col-span-5" delay={1}>
          <SectionTitle aside={<span className="text-[11px] text-ink/40">7 hari terakhir</span>}>Menu terlaris</SectionTitle>
          {weekItems.length === 0 ? (
            <EmptyState title="Belum ada penjualan minggu ini" />
          ) : (
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Menu</th>
                    <th className="text-right">Terjual</th>
                    <th className="text-right">Omzet</th>
                  </tr>
                </thead>
                <tbody>
                  {weekItems.map((w) => (
                    <tr key={w.name}>
                      <td className="font-medium">{w.name}</td>
                      <td className="num text-right">{w._sum.qty || 0}</td>
                      <td className="num whitespace-nowrap text-right font-semibold">{formatIDR(toNum(w._sum.lineTotal))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="xl:col-span-4" delay={2}>
          <SectionTitle>Pasangan menu (market basket)</SectionTitle>
          {topPairs.length === 0 ? (
            <p className="text-xs text-ink/50">Belum ada pasangan menu yang cukup data.</p>
          ) : (
            <ul className="space-y-2.5">
              {topPairs.map(([pair, count]) => (
                <li key={pair} className="flex items-center justify-between gap-3 rounded-2xl bg-violet-soft/45 px-3.5 py-2.5 text-xs">
                  <span className="font-medium">{pair}</span>
                  <span className="num shrink-0 font-semibold text-violet">{count}×</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-2 xl:col-span-12" delay={3} coreClassName="p-5">
          <SectionTitle aside={<span className="text-[11px] text-ink/40">HPP dihitung ulang dari resep terkini + faktor susut</span>}>Margin menu & rekayasa menu</SectionTitle>
          {margins.length === 0 ? (
            <p className="text-xs text-ink/50">Belum ada menu dengan resep BOM untuk dihitung marginnya.</p>
          ) : (
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Menu</th>
                    <th className="text-right">Harga jual</th>
                    <th className="text-right">HPP resep</th>
                    <th className="text-right">Margin</th>
                    <th className="text-right">Margin %</th>
                    <th>Kategori</th>
                  </tr>
                </thead>
                <tbody>
                  {margins.slice(0, 12).map((m) => (
                    <tr key={m.id}>
                      <td>
                        <p className="font-semibold">{m.name}</p>
                        <p className="text-[11px] text-ink/40">{m.sku}</p>
                      </td>
                      <td className="num whitespace-nowrap text-right">{formatIDR(m.price)}</td>
                      <td className="num whitespace-nowrap text-right">{formatIDR(m.cost)}</td>
                      <td className="num whitespace-nowrap text-right font-semibold">{formatIDR(m.margin)}</td>
                      <td className={`num text-right font-semibold ${m.marginPct >= 50 ? "text-mint" : m.marginPct >= 25 ? "text-olive" : "text-coral"}`}>{m.marginPct}%</td>
                      <td><Badge tone={m.marginPct >= 50 ? "mint" : m.marginPct >= 25 ? "olive" : "coral"}>{m.marginPct >= 50 ? "Bintang" : m.marginPct >= 25 ? "Andalan" : "Evaluasi harga"}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2 xl:col-span-12" delay={3}>
          <SectionTitle>Perlu dicek (fraud)</SectionTitle>
          {flagged.length === 0 ? (
            <p className="text-xs text-ink/50">Tidak ada transaksi bertanda risiko dalam 7 hari terakhir.</p>
          ) : (
            <ul className="space-y-2.5">
              {flagged.map((o) => (
                <li key={o.id} className="rounded-2xl bg-[#fbeceb]/70 px-3.5 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{o.orderNo}</span>
                    <span className="num font-semibold text-coral">{formatIDR(toNum(o.total), true)}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-ink/55">{o.fraudNote || "Ditandai sistem"}</p>
                  <p className="num mt-0.5 text-[10px] text-ink/40">{formatDate(o.createdAt, true)} · {o.user?.name || "Sistem"}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-ink/45">
            <span className="shrink-0"><Badge tone="sun">Aturan</Badge></span>
            <span>Transaksi ditandai bila diskon lebih dari 30% atau kembalian tunai lebih dari Rp 1 juta.</span>
          </p>
        </Card>
      </div>
    </div>
  );
}
