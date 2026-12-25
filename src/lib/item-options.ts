export type PackageOptionValue = string | { name?: string }[] | null | undefined;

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
