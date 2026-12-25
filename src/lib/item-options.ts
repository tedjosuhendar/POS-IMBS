export type PackageOptionValue = string | { name?: string; menuItemId?: string }[] | null | undefined;

/** Ambil menuItemId komponen paket dari kolom JSON OrderItem.packageOptions. */
export function packageOptionIds(value: PackageOptionValue): string[] {
  if (!value) return [];
  const list = Array.isArray(value) ? value : (() => {
    try {
      return JSON.parse(value) as { menuItemId?: string }[];
    } catch {
      return [];
    }
  })();
  return list.map((o) => o.menuItemId || "").filter(Boolean);
}

/** Ambil nama komponen paket dari kolom JSON OrderItem.packageOptions. */
export function packageOptionNames(value: PackageOptionValue): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((o) => o.name || "").filter(Boolean);
  try {
    return (JSON.parse(value) as { name?: string }[]).map((o) => o.name || "").filter(Boolean);
  } catch {
    return [];
  }
}
