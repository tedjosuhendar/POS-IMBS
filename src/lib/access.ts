export type Role = "SUPER_ADMIN" | "ADMIN_POS" | "KASIR" | "KITCHEN" | "GUDANG" | "FINANCE";

export const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN_POS: "Admin POS",
  KASIR: "Kasir",
  KITCHEN: "Dapur",
  GUDANG: "Gudang",
  FINANCE: "Keuangan",
};

export type ModuleKey =
  | "dashboard"
  | "pos"
  | "kds"
  | "reservations"
  | "loyalty"
  | "insights"
  | "inventory"
  | "purchasing"
  | "production"
  | "b2b"
  | "finance"
  | "accounting"
  | "assets"
  | "settings"
  | "audit";

export const MODULE_ACCESS: Record<ModuleKey, Role[]> = {
  dashboard: ["SUPER_ADMIN", "ADMIN_POS", "KASIR", "KITCHEN", "GUDANG", "FINANCE"],
  pos: ["SUPER_ADMIN", "ADMIN_POS", "KASIR"],
  kds: ["SUPER_ADMIN", "ADMIN_POS", "KASIR", "KITCHEN"],
  reservations: ["SUPER_ADMIN", "ADMIN_POS", "KASIR"],
  loyalty: ["SUPER_ADMIN", "ADMIN_POS", "KASIR"],
  insights: ["SUPER_ADMIN", "ADMIN_POS"],
  inventory: ["SUPER_ADMIN", "ADMIN_POS", "GUDANG", "KITCHEN"],
  purchasing: ["SUPER_ADMIN", "ADMIN_POS", "GUDANG", "FINANCE"],
  production: ["SUPER_ADMIN", "ADMIN_POS", "GUDANG", "KITCHEN"],
  b2b: ["SUPER_ADMIN", "ADMIN_POS", "FINANCE"],
  finance: ["SUPER_ADMIN", "FINANCE"],
  accounting: ["SUPER_ADMIN", "FINANCE"],
  assets: ["SUPER_ADMIN", "FINANCE"],
  settings: ["SUPER_ADMIN", "ADMIN_POS"],
  audit: ["SUPER_ADMIN"],
};

export function can(role: string | undefined | null, module: ModuleKey) {
  return !!role && MODULE_ACCESS[module].includes(role as Role);
}

export const NAV_GROUPS: { label: string; items: { href: string; label: string; module: ModuleKey }[] }[] = [
  {
    label: "Ringkasan",
    items: [
      { href: "/dashboard", label: "Dashboard", module: "dashboard" },
      { href: "/insights", label: "OLIN AI", module: "insights" },
    ],
  },
  {
    label: "Front of House",
    items: [
      { href: "/pos", label: "Kasir (POS)", module: "pos" },
      { href: "/kds", label: "Kitchen Display", module: "kds" },
      { href: "/reservations", label: "Reservasi", module: "reservations" },
      { href: "/loyalty", label: "Loyalitas", module: "loyalty" },
    ],
  },
  {
    label: "Back Office",
    items: [
      { href: "/inventory", label: "Persediaan", module: "inventory" },
      { href: "/purchasing", label: "Pengadaan", module: "purchasing" },
      { href: "/production", label: "Produksi & Resep", module: "production" },
      { href: "/b2b", label: "Sales Material", module: "b2b" },
      { href: "/finance", label: "Keuangan & Anggaran", module: "finance" },
      { href: "/accounting", label: "Akuntansi & Pajak", module: "accounting" },
      { href: "/assets", label: "Aset Tetap", module: "assets" },
    ],
  },
  {
    label: "Sistem",
    items: [
      { href: "/settings", label: "Pengaturan", module: "settings" },
      { href: "/audit", label: "Jejak Audit", module: "audit" },
    ],
  },
];
