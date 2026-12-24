"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarBlank, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { formatDate } from "@/lib/money";
import { Badge, Card, PageHeader, SectionTitle, EmptyState } from "@/components/ui";

type TableLite = { id: string; name: string; capacity: number; area: string; status: string };
type ResRow = { id: string; customerName: string; phone: string; pax: number; dateTime: string; status: string; notes: string | null; tableName: string | null; staffName: string | null };

const STATUS_LABEL: Record<string, string> = { BOOKED: "Dipesan", SEATED: "Sudah datang", DONE: "Selesai", CANCELLED: "Dibatalkan" };

export default function ReservationsClient({ branch, tables, reservations }: { branch: { id: string; name: string }; tables: TableLite[]; reservations: ResRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pax, setPax] = useState("2");
  const [dateTime, setDateTime] = useState(() => {
    const d = new Date();
    d.setHours(d.getHours() + 2, 0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [tableId, setTableId] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4000);
  }

  async function submit() {
    if (!name.trim() || !phone.trim()) return notify("err", "Nama dan nomor telepon wajib diisi");
    setBusy("create");
    const res = await fetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branchId: branch.id, customerName: name, phone, pax: Number(pax) || 2, dateTime: new Date(dateTime).toISOString(), tableId: tableId || null, notes }),
    });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Reservasi gagal");
    notify("ok", `Reservasi ${data.reservation.customerName} tercatat`);
    setName("");
    setPhone("");
    setNotes("");
    setTableId("");
    router.refresh();
  }

  async function setStatus(id: string, status: string) {
    setBusy(id);
    const res = await fetch("/api/reservations", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal mengubah status");
    notify("ok", "Status reservasi diperbarui");
    router.refresh();
  }

  const upcoming = reservations.filter((r) => r.status === "BOOKED" || r.status === "SEATED");
  const history = reservations.filter((r) => r.status === "DONE" || r.status === "CANCELLED");

  return (
    <div className="space-y-4">
      <PageHeader title="Reservasi" description={`Pemesanan meja sebelum tamu datang ke ${branch.name}.`} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <SectionTitle>Buat reservasi</SectionTitle>
          <div className="space-y-3">
            <label className="block">
              <span className="field-label">Nama tamu</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Keluarga Hartono" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Telepon</span>
                <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0812…" />
              </label>
              <label>
                <span className="field-label">Jumlah orang</span>
                <input type="number" min={1} className="input num" value={pax} onChange={(e) => setPax(e.target.value)} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">Waktu datang</span>
                <input type="datetime-local" className="input" value={dateTime} onChange={(e) => setDateTime(e.target.value)} />
              </label>
              <label>
                <span className="field-label">Meja (opsional)</span>
                <select className="select" value={tableId} onChange={(e) => setTableId(e.target.value)}>
                  <option value="">Belum ditentukan</option>
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · {t.capacity} org · {t.status === "RESERVED" ? "sudah dipesan" : t.status === "OCCUPIED" ? "terisi" : "kosong"}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="field-label">Catatan</span>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Contoh: meja dekat jendela" />
            </label>
            <button onClick={submit} disabled={busy === "create"} className="btn btn-sun w-full">
              <CalendarBlank size={16} weight="light" /> {busy === "create" ? "Menyimpan…" : "Simpan reservasi"}
            </button>
          </div>
        </Card>

        <div className="space-y-4 xl:col-span-8">
          <Card delay={1}>
            <SectionTitle aside={<span className="text-[11px] text-ink/40">{upcoming.length} reservasi aktif</span>}>Akan datang</SectionTitle>
            {upcoming.length === 0 ? (
              <EmptyState title="Belum ada reservasi aktif" description="Reservasi baru akan tampil di sini." />
            ) : (
              <div className="space-y-2.5">
                {upcoming.map((r) => (
                  <div key={r.id} className="flex flex-col gap-3 rounded-2xl border border-violet/8 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold">
                        {r.customerName} <span className="font-normal text-ink/45">· {r.pax} orang</span>
                      </p>
                      <p className="num mt-0.5 text-[11px] text-ink/50">
                        {formatDate(r.dateTime, true)} · {r.tableName || "meja belum ditentukan"} · {r.phone}
                      </p>
                      {r.notes && <p className="mt-1 text-[11px] text-ink/50">{r.notes}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={r.status === "BOOKED" ? "sun" : "lavender"}>{STATUS_LABEL[r.status]}</Badge>
                      {r.status === "BOOKED" && (
                        <button onClick={() => setStatus(r.id, "SEATED")} disabled={busy === r.id} className="btn btn-violet btn-sm">
                          Tandai datang
                        </button>
                      )}
                      <button onClick={() => setStatus(r.id, "DONE")} disabled={busy === r.id} className="btn btn-soft btn-sm">
                        Selesai
                      </button>
                      <button onClick={() => setStatus(r.id, "CANCELLED")} disabled={busy === r.id} className="btn btn-danger btn-sm">
                        Batal
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {history.length > 0 && (
            <Card delay={2}>
              <SectionTitle>Riwayat reservasi</SectionTitle>
              <div className="thin-scroll -mx-2 overflow-x-auto px-2">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Tamu</th>
                      <th>Waktu</th>
                      <th>Meja</th>
                      <th className="text-right">Orang</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((r) => (
                      <tr key={r.id}>
                        <td className="font-medium">{r.customerName}</td>
                        <td className="num text-ink/55">{formatDate(r.dateTime, true)}</td>
                        <td className="text-ink/55">{r.tableName || "—"}</td>
                        <td className="num text-right">{r.pax}</td>
                        <td><Badge tone={r.status === "DONE" ? "mint" : "coral"}>{STATUS_LABEL[r.status]}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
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
