"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Storefront, WarningCircle } from "@phosphor-icons/react";
import { formatIDR, CHANNELS } from "@/lib/money";
import { STATIONS } from "@/lib/escpos";
import { ROLE_LABEL } from "@/lib/access";
import { Badge, Card, PageHeader, SectionTitle } from "@/components/ui";

type BranchRow = { id: string; code: string; name: string; type: string; address: string | null; phone: string | null; taxRate: number; serviceRate: number };
type UserRow = { id: string; name: string; email: string; role: string; isActive: boolean; branchName: string };
type MenuRow = { id: string; sku: string; name: string; categoryName: string; station: string; price: number; isActive: boolean; dailyStockLimit: number | null; isPackage: boolean };
type PromoRow = { id: string; name: string; type: string; value: number; minPurchase: number; channel: string | null; branchId: string | null; freeItemId: string | null; isActive: boolean };

const PROMO_TYPE: Record<string, string> = { PERCENT: "Diskon %", AMOUNT: "Potongan Rp", FREE_ITEM: "Item gratis" };

function formatPromo(p: PromoRow) {
  if (p.type === "PERCENT") return `Diskon ${p.value}%`;
  if (p.type === "AMOUNT") return `Potongan ${formatIDR(p.value)}`;
  return "Item gratis";
}

function MenuEditRow({ row }: { row: MenuRow }) {
  const router = useRouter();
  const [price, setPrice] = useState(String(row.price));
  const [limit, setLimit] = useState(row.dailyStockLimit != null ? String(row.dailyStockLimit) : "");
  const [station, setStation] = useState(row.station || "KITCHEN");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(isActive?: boolean) {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/settings/menu", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id, price: Number(price) || row.price, dailyStockLimit: limit === "" ? null : Number(limit), station, ...(isActive !== undefined ? { isActive } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || "Gagal menyimpan menu");
    router.refresh();
  }

  return (
    <tr>
      <td>
        <p className="font-semibold">{row.name}</p>
        <p className="text-[11px] text-ink/40">{row.sku} · {row.categoryName}{row.isPackage ? " · paket" : ""}</p>
      </td>
      <td>
        <input type="number" className="input num !w-28 !py-1.5 !text-xs" value={price} onChange={(e) => setPrice(e.target.value)} aria-label={`Harga ${row.name}`} />
      </td>
      <td>
        <input type="number" className="input num !w-24 !py-1.5 !text-xs" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="—" aria-label={`Batas harian ${row.name}`} />
      </td>
      <td>
        <select className="select !w-36 !py-1.5 !text-xs" value={station} onChange={(e) => setStation(e.target.value)} aria-label={`Stasiun cetak ${row.name}`}>
          {STATIONS.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
      </td>
      <td>
        <Badge tone={row.isActive ? "mint" : "neutral"}>{row.isActive ? "Tersedia" : "Nonaktif"}</Badge>
      </td>
      <td>
        <div className="flex gap-1.5">
          <button onClick={() => save()} disabled={busy} className="btn btn-soft btn-sm">
            {busy ? "…" : "Simpan"}
          </button>
          <button onClick={() => save(!row.isActive)} disabled={busy} className="btn btn-ghost btn-sm">
            {row.isActive ? "Nonaktifkan" : "Aktifkan"}
          </button>
        </div>
        {err && <p role="alert" className="mt-1 text-[11px] font-medium text-coral">{err}</p>}
      </td>
    </tr>
  );
}

export default function SettingsClient({
  canManage,
  branches,
  users,
  categories,
  menus,
  promos,
}: {
  canManage: boolean;
  branches: BranchRow[];
  users: UserRow[];
  categories: { id: string; name: string }[];
  menus: MenuRow[];
  promos: PromoRow[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"menu" | "promo" | "users" | "branches">("menu");
  const tabs: ["menu" | "promo" | "users" | "branches", string][] = canManage
    ? [
        ["menu", "Menu & harga"],
        ["promo", "Promosi"],
        ["users", "Pengguna"],
        ["branches", "Cabang"],
      ]
    : [
        ["menu", "Menu & harga"],
        ["promo", "Promosi"],
      ];
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const [mName, setMName] = useState("");
  const [mSku, setMSku] = useState("");
  const [mCategory, setMCategory] = useState(categories[0]?.id || "");
  const [mStation, setMStation] = useState("KITCHEN");
  const [mPrice, setMPrice] = useState("");
  const [mLimit, setMLimit] = useState("");
  const [mDesc, setMDesc] = useState("");
  const [mIcon, setMIcon] = useState("bowl");

  const [pName, setPName] = useState("");
  const [pType, setPType] = useState("PERCENT");
  const [pValue, setPValue] = useState("");
  const [pMin, setPMin] = useState("0");
  const [pFreeItem, setPFreeItem] = useState("");
  const [pChannel, setPChannel] = useState("");
  const [pBranch, setPBranch] = useState("");

  const [uName, setUName] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uRole, setURole] = useState("KASIR");
  const [uPin, setUPin] = useState("");
  const [uPassword, setUPassword] = useState("demo1234");
  const [uBranch, setUBranch] = useState(branches[0]?.id || "");

  const [bName, setBName] = useState("");
  const [bCode, setBCode] = useState("");
  const [bType, setBType] = useState("OUTLET");
  const [bAddress, setBAddress] = useState("");
  const [bTax, setBTax] = useState("11");
  const [bService, setBService] = useState("5");

  function notify(kind: "ok" | "err", msg: string) {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4200);
  }

  async function call(key: string, url: string, method: "POST" | "PATCH", body: unknown, okMsg: string, reset: () => void) {
    setBusy(key);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return notify("err", data.error || "Gagal menyimpan");
    notify("ok", okMsg);
    reset();
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Pengaturan"
        description={canManage ? "Katalog menu, promosi per outlet, pengguna dengan peran, dan cabang." : "Katalog menu dan promosi per outlet. Pengguna dan cabang hanya dapat diubah Super Admin."}
      />

      <div className="rise flex flex-wrap gap-1.5 rounded-full bg-white/70 p-1.5 ring-1 ring-violet/8 sm:w-fit">
        {tabs.map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} className={`rounded-full px-4 py-2 text-xs font-semibold transition-all duration-500 ${tab === key ? "bg-violet text-white" : "text-ink/55 hover:bg-violet-soft"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "menu" && (
        <div className="space-y-4">
          <Card>
            <SectionTitle>Tambah menu</SectionTitle>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label>
                <span className="field-label">Nama menu</span>
                <input className="input" value={mName} onChange={(e) => setMName(e.target.value)} placeholder="Contoh: Es Kopi Pandan" />
              </label>
              <label>
                <span className="field-label">SKU (opsional)</span>
                <input className="input" value={mSku} onChange={(e) => setMSku(e.target.value)} placeholder="Otomatis" />
              </label>
              <label>
                <span className="field-label">Kategori</span>
                <select className="select" value={mCategory} onChange={(e) => setMCategory(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="field-label">Stasiun cetak</span>
                <select className="select" value={mStation} onChange={(e) => setMStation(e.target.value)}>
                  {STATIONS.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="field-label">Harga (Rp)</span>
                <input type="number" min={0} className="input num" value={mPrice} onChange={(e) => setMPrice(e.target.value)} />
              </label>
              <label>
                <span className="field-label">Batas stok harian</span>
                <input type="number" min={0} className="input num" value={mLimit} onChange={(e) => setMLimit(e.target.value)} placeholder="Tanpa batas" />
              </label>
              <label>
                <span className="field-label">Ikon</span>
                <select className="select" value={mIcon} onChange={(e) => setMIcon(e.target.value)}>
                  {["coffee", "leaf", "cup", "bowl", "flame", "cookie", "package"].map((i) => (
                    <option key={i} value={i}>{i}</option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="field-label">Deskripsi</span>
                <input className="input" value={mDesc} onChange={(e) => setMDesc(e.target.value)} placeholder="Komposisi singkat" />
              </label>
            </div>
            <button
              onClick={() =>
                call("menu", "/api/settings/menu", "POST", { name: mName, sku: mSku, categoryId: mCategory, station: mStation, price: Number(mPrice), dailyStockLimit: mLimit ? Number(mLimit) : null, description: mDesc, icon: mIcon }, "Menu baru ditambahkan", () => { setMName(""); setMSku(""); setMPrice(""); setMLimit(""); setMDesc(""); setMStation("KITCHEN"); })
              }
              disabled={busy === "menu"}
              className="btn btn-sun mt-4"
            >
              {busy === "menu" ? "Menyimpan…" : "Tambah menu"}
            </button>
          </Card>

          <Card delay={1} coreClassName="p-5">
            <SectionTitle aside={<span className="text-[11px] text-ink/40">{menus.length} menu</span>}>Katalog menu, harga & batas harian</SectionTitle>
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Menu</th>
                    <th>Harga dasar</th>
                    <th>Batas harian</th>
                    <th>Stasiun cetak</th>
                    <th>Status</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {menus.map((m) => (
                    <MenuEditRow key={m.id} row={m} />
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {tab === "promo" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-4">
            <SectionTitle>Buat promosi</SectionTitle>
            <div className="space-y-3">
              <label className="block">
                <span className="field-label">Nama promo</span>
                <input className="input" value={pName} onChange={(e) => setPName(e.target.value)} placeholder="Contoh: Promo Gajian 15%" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Tipe</span>
                  <select className="select" value={pType} onChange={(e) => setPType(e.target.value)}>
                    <option value="PERCENT">Diskon persen</option>
                    <option value="AMOUNT">Potongan Rp</option>
                    <option value="FREE_ITEM">Item gratis</option>
                  </select>
                </label>
                {pType !== "FREE_ITEM" ? (
                  <label>
                    <span className="field-label">Nilai</span>
                    <input type="number" min={0} className="input num" value={pValue} onChange={(e) => setPValue(e.target.value)} />
                  </label>
                ) : (
                  <label>
                    <span className="field-label">Menu gratis</span>
                    <select className="select" value={pFreeItem} onChange={(e) => setPFreeItem(e.target.value)}>
                      <option value="">Pilih…</option>
                      {menus.filter((m) => !m.isPackage).map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Min. belanja (Rp)</span>
                  <input type="number" min={0} className="input num" value={pMin} onChange={(e) => setPMin(e.target.value)} />
                </label>
                <label>
                  <span className="field-label">Kanal</span>
                  <select className="select" value={pChannel} onChange={(e) => setPChannel(e.target.value)}>
                    <option value="">Semua kanal</option>
                    {Object.entries(CHANNELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="field-label">Cabang</span>
                <select className="select" value={pBranch} onChange={(e) => setPBranch(e.target.value)}>
                  <option value="">Semua cabang</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => call("promo", "/api/settings/promos", "POST", { name: pName, type: pType, value: Number(pValue), minPurchase: Number(pMin) || 0, freeItemId: pFreeItem, channel: pChannel, branchId: pBranch }, "Promo ditambahkan", () => { setPName(""); setPValue(""); setPMin("0"); setPFreeItem(""); setPChannel(""); setPBranch(""); })}
                disabled={busy === "promo"}
                className="btn btn-sun w-full"
              >
                {busy === "promo" ? "Menyimpan…" : "Tambah promo"}
              </button>
            </div>
          </Card>

          <Card className="xl:col-span-8" delay={1}>
            <SectionTitle>Daftar promo</SectionTitle>
            <div className="space-y-2.5">
              {promos.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet/8 p-4">
                  <div>
                    <p className="text-sm font-semibold">{p.name}</p>
                    <p className="mt-0.5 text-[11px] text-ink/50">
                      {formatPromo(p)} · min. belanja {formatIDR(p.minPurchase)} · {p.channel ? CHANNELS[p.channel] || p.channel : "semua kanal"} · {p.branchId ? branches.find((b) => b.id === p.branchId)?.name || "cabang" : "semua cabang"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={p.isActive ? "mint" : "neutral"}>{p.isActive ? "Aktif" : "Nonaktif"}</Badge>
                    <button onClick={() => call(`promo-${p.id}`, "/api/settings/promos", "PATCH", { id: p.id, isActive: !p.isActive }, p.isActive ? "Promo dinonaktifkan" : "Promo diaktifkan", () => {})} disabled={busy === `promo-${p.id}`} className="btn btn-soft btn-sm">
                      {p.isActive ? "Nonaktifkan" : "Aktifkan"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {canManage && tab === "users" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-4">
            <SectionTitle>Tambah pengguna</SectionTitle>
            <div className="space-y-3">
              <label className="block">
                <span className="field-label">Nama</span>
                <input className="input" value={uName} onChange={(e) => setUName(e.target.value)} />
              </label>
              <label className="block">
                <span className="field-label">Email</span>
                <input type="email" className="input" value={uEmail} onChange={(e) => setUEmail(e.target.value)} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Peran</span>
                  <select className="select" value={uRole} onChange={(e) => { const role = e.target.value; setURole(role); if (["KASIR", "KITCHEN", "GUDANG"].includes(role) && !uBranch) setUBranch(branches[0]?.id || ""); }}>
                    {Object.entries(ROLE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="field-label">PIN (4 digit)</span>
                  <input className="input num" inputMode="numeric" maxLength={4} value={uPin} onChange={(e) => setUPin(e.target.value.replace(/\D/g, ""))} />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Kata sandi</span>
                  <input className="input" value={uPassword} onChange={(e) => setUPassword(e.target.value)} />
                </label>
                <label>
                  <span className="field-label">Cabang</span>
                  <select className="select" value={uBranch} onChange={(e) => setUBranch(e.target.value)}>
                    {!["KASIR", "KITCHEN", "GUDANG"].includes(uRole) && <option value="">Semua cabang</option>}
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              <button onClick={() => call("user", "/api/settings/users", "POST", { name: uName, email: uEmail, role: uRole, pin: uPin, password: uPassword, branchId: uBranch || null }, "Pengguna ditambahkan", () => { setUName(""); setUEmail(""); setUPin(""); })} disabled={busy === "user"} className="btn btn-sun w-full">
                {busy === "user" ? "Menyimpan…" : "Tambah pengguna"}
              </button>
              <p className="text-[11px] leading-relaxed text-ink/45">Jumlah akun kasir tidak dibatasi. Pembatasan fitur diatur lewat peran: Super Admin, Admin POS, Kasir, Dapur, Gudang, dan Keuangan. Kasir, Dapur, dan Gudang wajib terikat ke satu cabang.</p>
            </div>
          </Card>

          <Card className="xl:col-span-8" delay={1} coreClassName="p-5">
            <SectionTitle aside={<span className="text-[11px] text-ink/40">{users.length} pengguna</span>}>Daftar pengguna & peran</SectionTitle>
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Nama</th>
                    <th>Email</th>
                    <th>Peran</th>
                    <th>Cabang</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="font-semibold">{u.name}</td>
                      <td className="text-ink/55">{u.email}</td>
                      <td><Badge tone="lavender">{ROLE_LABEL[u.role] || u.role}</Badge></td>
                      <td className="text-ink/55">{u.branchName}</td>
                      <td>{u.isActive ? <Badge tone="mint">Aktif</Badge> : <Badge tone="neutral">Nonaktif</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {canManage && tab === "branches" && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-4">
            <SectionTitle>Tambah cabang</SectionTitle>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">Kode</span>
                  <input className="input" value={bCode} onChange={(e) => setBCode(e.target.value.toUpperCase())} placeholder="BDG" />
                </label>
                <label>
                  <span className="field-label">Tipe</span>
                  <select className="select" value={bType} onChange={(e) => setBType(e.target.value)}>
                    <option value="OUTLET">Outlet</option>
                    <option value="CENTRAL_KITCHEN">Central kitchen</option>
                    <option value="WAREHOUSE">Gudang</option>
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="field-label">Nama cabang</span>
                <input className="input" value={bName} onChange={(e) => setBName(e.target.value)} placeholder="IMBS Bandung" />
              </label>
              <label className="block">
                <span className="field-label">Alamat</span>
                <input className="input" value={bAddress} onChange={(e) => setBAddress(e.target.value)} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="field-label">PPN (%)</span>
                  <input type="number" className="input num" value={bTax} onChange={(e) => setBTax(e.target.value)} />
                </label>
                <label>
                  <span className="field-label">Service (%)</span>
                  <input type="number" className="input num" value={bService} onChange={(e) => setBService(e.target.value)} />
                </label>
              </div>
              <button onClick={() => call("branch", "/api/settings/branches", "POST", { code: bCode, name: bName, type: bType, address: bAddress, taxRate: Number(bTax), serviceRate: Number(bService) }, "Cabang baru dibuat", () => { setBCode(""); setBName(""); setBAddress(""); })} disabled={busy === "branch"} className="btn btn-sun w-full">
                <Storefront size={16} weight="light" /> {busy === "branch" ? "Menyimpan…" : "Tambah cabang"}
              </button>
            </div>
          </Card>

          <Card className="xl:col-span-8" delay={1} coreClassName="p-5">
            <SectionTitle>Daftar cabang</SectionTitle>
            <div className="thin-scroll -mx-2 overflow-x-auto px-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Cabang</th>
                    <th>Tipe</th>
                    <th>Alamat</th>
                    <th className="text-right">PPN</th>
                    <th className="text-right">Service</th>
                  </tr>
                </thead>
                <tbody>
                  {branches.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <p className="font-semibold">{b.name}</p>
                        <p className="text-[11px] text-ink/40">{b.code} · {b.phone || "—"}</p>
                      </td>
                      <td><Badge tone={b.type === "OUTLET" ? "lavender" : "olive"}>{b.type === "OUTLET" ? "Outlet" : b.type === "CENTRAL_KITCHEN" ? "Central kitchen" : "Gudang"}</Badge></td>
                      <td className="text-ink/55">{b.address || "—"}</td>
                      <td className="num text-right">{b.taxRate}%</td>
                      <td className="num text-right">{b.serviceRate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {toast && (
        <div role="status" className={`sheet-in fixed bottom-5 left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-lg ${toast.kind === "ok" ? "bg-violet text-white" : "bg-[#fbeceb] text-coral"}`}>
          {toast.kind === "ok" ? <CheckCircle size={15} weight="light" /> : <WarningCircle size={15} weight="light" />}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
