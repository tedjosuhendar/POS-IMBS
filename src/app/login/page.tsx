import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getSession();
  if (session) redirect("/dashboard");
  const users = await prisma.user.findMany({
    where: { isActive: true },
    select: { email: true, name: true, role: true, pin: true, branch: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });

  return (
    <main className="relative min-h-dvh overflow-hidden bg-canvas lg:grid lg:grid-cols-[1.05fr_1fr]">
      {/* Panel kiri */}
      <section className="relative hidden flex-col justify-between overflow-hidden bg-[linear-gradient(160deg,#241d5a_0%,#342c76_55%,#342c75_100%)] p-12 text-white lg:flex xl:p-16">
        <div className="pointer-events-none absolute -right-40 -top-32 h-[520px] w-[520px] rounded-full bg-[#8F86D8]/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-48 -left-24 h-[460px] w-[460px] rounded-full bg-[#C4C0DB]/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sun font-display text-xl font-semibold text-violet">i</span>
          <div>
            <p className="text-lg font-semibold tracking-tight">imbs.</p>
            <p className="text-xs text-lavender/80">Point of Sales multi-cabang</p>
          </div>
        </div>

        <div className="relative max-w-xl">
          <h1 className="display text-[clamp(2.6rem,4.4vw,4.2rem)] font-semibold text-white">
            Kasir, dapur, gudang, dan buku besar di satu meja.
          </h1>
          <p className="mt-6 max-w-md text-[15px] leading-relaxed text-lavender">
            Satu transaksi di meja kasir langsung memotong stok bahan, masuk antrean dapur, dan membentuk jurnal akuntansi.
          </p>

          <div className="mt-10 grid grid-cols-3 gap-3">
            {[
              ["POS", "Meja, paket, shift, offline"],
              ["Core", "Beli, stok, produksi, buku besar"],
              ["Ops", "QR order, KDS, reservasi, loyalitas"],
            ].map(([title, desc]) => (
              <div key={title} className="rounded-2xl bg-white/8 p-4 ring-1 ring-white/10">
                <p className="text-sm font-semibold text-sun">{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-lavender/85">{desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative flex items-center gap-3 text-xs text-lavender/70">
          <span className="h-2 w-2 rounded-full bg-sun" />
          3 cabang aktif · 15 menu · 24 bahan baku · siap dipakai
        </div>
      </section>

      {/* Panel kanan */}
      <section className="relative flex min-h-dvh items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet font-display text-xl font-semibold text-sun">i</span>
            <p className="text-lg font-semibold tracking-tight">imbs.</p>
          </div>
          <h2 className="display text-4xl font-semibold">Masuk ke meja kerja.</h2>
          <p className="mt-2 text-sm text-ink/55">Pilih akun demo atau masukkan email dan kata sandi.</p>
          <LoginForm users={users} />
        </div>
      </section>
    </main>
  );
}
