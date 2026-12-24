import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/access";
import { Card, PageHeader, SectionTitle, EmptyState, Badge } from "@/components/ui";
import { formatDate } from "@/lib/money";

export const dynamic = "force-dynamic";

const ACTION_LABEL: Record<string, string> = {
  REFUND: "Refund pesanan",
  PERIOD_CLOSE: "Tutup periode",
  USER_CREATE: "Tambah pengguna",
  MENU_CREATE: "Tambah menu",
  MENU_UPDATE: "Ubah menu/harga",
  PROMO_CREATE: "Tambah promo",
  PROMO_UPDATE: "Ubah promo",
  SHIFT_CLOSE: "Tutup shift",
  JOURNAL_MANUAL: "Jurnal manual",
  CHANNEL_ORDER: "Pesanan kanal delivery",
};

export default async function AuditPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "audit")) redirect("/dashboard");

  const [logs, branches] = await Promise.all([
    prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 200 }),
    prisma.branch.findMany({ select: { id: true, name: true } }),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));

  return (
    <div className="space-y-4">
      <PageHeader title="Jejak audit" description="Catatan aksi sensitif: refund, diskon/ubah harga, pengguna, tutup shift, tutup periode, dan jurnal manual." />
      <Card coreClassName="p-5">
        <SectionTitle aside={<span className="text-[11px] text-ink/40">200 kejadian terakhir</span>}>Riwayat aksi</SectionTitle>
        {logs.length === 0 ? (
          <EmptyState title="Belum ada jejak audit" description="Aksi sensitif yang dilakukan pengguna akan tercatat di sini." />
        ) : (
          <div className="thin-scroll -mx-2 overflow-x-auto px-2">
            <table className="table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Pengguna</th>
                  <th>Aksi</th>
                  <th>Objek</th>
                  <th>Cabang</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="num whitespace-nowrap text-ink/55">{formatDate(l.createdAt, true)}</td>
                    <td className="font-semibold">{l.userName || l.userId || "sistem"}</td>
                    <td><Badge tone="lavender">{ACTION_LABEL[l.action] || l.action}</Badge></td>
                    <td className="text-ink/55">{l.entity}{l.entityId ? ` · ${l.entityId.slice(-6)}` : ""}</td>
                    <td className="text-ink/55">{l.branchId ? branchName.get(l.branchId) || "—" : "—"}</td>
                    <td className="max-w-[280px] break-words text-[11px] text-ink/60">{l.detail || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
