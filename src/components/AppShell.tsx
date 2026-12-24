"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  SquaresFour,
  Storefront,
  CookingPot,
  CalendarBlank,
  Coin,
  Package,
  ShoppingCart,
  Factory,
  Handshake,
  Wallet,
  BookOpen,
  Buildings,
  Gear,
  ChartLineUp,
  SignOut,
  List,
  X,
  ArrowSquareIn,
  Monitor,
  QrCode,
  ShieldCheck,
} from "@phosphor-icons/react";
import { NAV_GROUPS, ROLE_LABEL, can } from "@/lib/access";

type Branch = { id: string; name: string; type: string };
type ShellUser = { id: string; name: string; role: string; branchId: string | null };

const ICONS: Record<string, React.ComponentType<{ size?: number; weight?: "thin" | "light" | "regular" | "bold" | "fill" | "duotone"; className?: string }>> = {
  "/dashboard": SquaresFour,
  "/insights": ChartLineUp,
  "/pos": Storefront,
  "/kds": CookingPot,
  "/reservations": CalendarBlank,
  "/loyalty": Coin,
  "/inventory": Package,
  "/purchasing": ShoppingCart,
  "/production": Factory,
  "/b2b": Handshake,
  "/finance": Wallet,
  "/accounting": BookOpen,
  "/assets": Buildings,
  "/settings": Gear,
  "/audit": ShieldCheck,
};

export default function AppShell({
  user,
  branches,
  activeBranchId,
  children,
}: {
  user: ShellUser;
  branches: Branch[];
  activeBranchId: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(user.role, i.module)) })).filter((g) => g.items.length > 0);
  const canOpenPos = can(user.role, "pos");
  const activeBranch = branches.find((b) => b.id === activeBranchId) || branches[0];
  const canSwitchBranch = branches.length > 1;

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  function switchBranch(id: string) {
    document.cookie = `imbs_branch=${id}; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`;
    router.refresh();
  }

  const nav = (
    <nav className="flex h-full flex-col">
      <Link href="/dashboard" className="flex items-center gap-3 px-3 py-2" onClick={() => setMobileOpen(false)}>
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sun font-display text-xl font-semibold text-violet">i</span>
        <span>
          <span className="block text-base font-semibold leading-tight text-white">imbs.</span>
          <span className="block text-[10px] tracking-wide text-lavender/70">Point of Sales</span>
        </span>
      </Link>

      <div className="thin-scroll mt-4 flex-1 space-y-3.5 overflow-y-auto pr-1">
        {groups.map((g) => (
          <div key={g.label}>
            <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-lavender/45">{g.label}</p>
            <div className="space-y-0.5">
              {g.items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                const Icon = ICONS[item.href] || SquaresFour;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 rounded-full px-3 py-1.5 text-[13px] font-medium transition-all duration-500 ${
                      active ? "bg-sun text-ink shadow-[0_10px_24px_-14px_rgba(229,217,21,0.9)]" : "text-lavender/85 hover:bg-white/10 hover:text-white"
                    }`}
                    style={{ transitionTimingFunction: "cubic-bezier(0.32,0.72,0,1)" }}
                  >
                    <Icon size={18} weight={active ? "bold" : "light"} />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 space-y-2 border-t border-white/10 pt-4">
        <div className="flex items-center gap-2 px-2">
          <a href="/pos/display" target="_blank" rel="noreferrer" className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white/8 px-2.5 py-2 text-[11px] font-medium text-lavender transition-colors hover:bg-white/15 hover:text-white">
            <Monitor size={14} weight="light" /> Layar tamu
          </a>
          <a href="/kiosk" target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white/8 px-2.5 py-2 text-[11px] font-medium text-lavender transition-colors hover:bg-white/15 hover:text-white">
            <QrCode size={14} weight="light" /> Kiosk
          </a>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-white/6 px-3 py-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-white">{user.name}</p>
            <p className="truncate text-[10px] text-lavender/65">{ROLE_LABEL[user.role] || user.role}</p>
          </div>
          <button onClick={logout} aria-label="Keluar" title="Keluar" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-lavender transition-colors hover:bg-sun hover:text-ink">
            <SignOut size={15} weight="light" />
          </button>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh">
      {/* Sidebar desktop: melayang, tidak menempel tepi */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[268px] p-3 lg:block">
        <div className="h-full rounded-[30px] bg-[linear-gradient(165deg,#241d5a_0%,#342c76_55%,#342c75_100%)] p-4 shadow-[0_30px_60px_-30px_rgba(28,23,69,0.6)]">
          {nav}
        </div>
      </aside>

      {/* Top bar mobile */}
      <div className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-violet/8 bg-canvas/85 px-4 py-3 backdrop-blur-xl lg:hidden">
        <Link href="/dashboard" className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet font-display text-base font-semibold text-sun">i</span>
          <span className="text-sm font-semibold">imbs.</span>
        </Link>
        <div className="flex items-center gap-2">
          {canSwitchBranch ? (
            <select aria-label="Pilih cabang" className="select !w-auto !py-1.5 !text-xs" value={activeBranchId} onChange={(e) => switchBranch(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="rounded-full bg-violet-soft px-3 py-1.5 text-[11px] font-semibold text-violet">{activeBranch?.name}</span>
          )}
          <button aria-label="Buka menu" onClick={() => setMobileOpen(true)} className="flex h-9 w-9 items-center justify-center rounded-full bg-violet text-white">
            <List size={18} weight="bold" />
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/50 backdrop-blur-md" onClick={() => setMobileOpen(false)} />
          <div className="sheet-in absolute inset-y-3 right-3 left-3 rounded-[28px] bg-[linear-gradient(165deg,#241d5a_0%,#342c76_55%,#342c75_100%)] p-4">
            <button aria-label="Tutup menu" onClick={() => setMobileOpen(false)} className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white">
              <X size={18} weight="bold" />
            </button>
            {nav}
          </div>
        </div>
      )}

      {/* Konten */}
      <div className="lg:pl-[268px]">
        <div className="hidden items-center justify-end gap-3 px-6 pt-5 lg:flex xl:px-10">
          <div className="flex items-center gap-2 rounded-full border border-violet/10 bg-white/70 py-1 pl-3 pr-1">
            <span className="text-[11px] font-medium text-ink/50">Cabang aktif</span>
            {canSwitchBranch ? (
              <select aria-label="Pilih cabang" className="select !w-auto !rounded-full !border-0 !bg-violet-soft !py-1.5 !pl-3 !pr-8 !text-xs !font-semibold !text-violet !shadow-none" value={activeBranchId} onChange={(e) => switchBranch(e.target.value)}>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="rounded-full bg-violet-soft px-3 py-1.5 text-xs font-semibold text-violet">{activeBranch?.name}</span>
            )}
          </div>
          {canOpenPos && (
            <a href="/pos" className="btn btn-soft btn-sm">
              <ArrowSquareIn size={15} weight="bold" /> Buka kasir
            </a>
          )}
        </div>
        <main className="px-4 pb-12 pt-5 sm:px-6 lg:px-6 lg:pt-6 xl:px-10">{children}</main>
      </div>
    </div>
  );
}
