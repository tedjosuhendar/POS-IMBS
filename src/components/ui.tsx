import Link from "next/link";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="rise mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="display text-[clamp(1.9rem,3vw,2.6rem)] font-semibold text-ink">{title}</h1>
        {description ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink/55">{description}</p> : null}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Card({
  children,
  className = "",
  coreClassName = "",
  delay,
}: {
  children: React.ReactNode;
  className?: string;
  coreClassName?: string;
  delay?: 1 | 2 | 3;
}) {
  return (
    <section className={`bezel rise ${delay ? `rise-${delay}` : ""} ${className}`}>
      <div className={`bezel-core h-full p-5 ${coreClassName}`}>{children}</div>
    </section>
  );
}

type Tone = "violet" | "olive" | "sun" | "lavender" | "mint" | "coral" | "neutral";

const TONES: Record<Tone, string> = {
  violet: "bg-violet-soft text-violet",
  olive: "bg-[#efe9d8] text-olive",
  sun: "bg-sun text-ink",
  lavender: "bg-lavender/35 text-violet",
  mint: "bg-[#e2f2eb] text-mint",
  coral: "bg-[#fbeceb] text-coral",
  neutral: "bg-ink/5 text-ink/60",
};

export function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: Tone }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none ${TONES[tone]}`}>{children}</span>;
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-violet/15 px-6 py-10 text-center">
      <p className="text-sm font-semibold text-ink/75">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink/50">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="text-sm font-semibold text-ink">{children}</h2>
      {aside}
    </div>
  );
}

export const STATUS_TONE: Record<string, Tone> = {
  PENDING: "sun",
  PREPARING: "lavender",
  READY: "mint",
  COMPLETED: "mint",
  CANCELLED: "coral",
  UNPAID: "coral",
  PAID: "mint",
  OPEN: "mint",
  CLOSED: "neutral",
  ACTIVE: "mint",
  DRAFT: "neutral",
  ORDERED: "sun",
  PARTIAL: "lavender",
  RECEIVED: "mint",
  CLOSED_ORDER: "neutral",
  REQUESTED: "sun",
  DELIVERED: "lavender",
  RECEIVED_TRF: "mint",
  PLANNED: "sun",
  IN_PROGRESS: "lavender",
  DONE: "mint",
  BOOKED: "sun",
  SEATED: "lavender",
  SOLD: "neutral",
  DISPOSED: "coral",
  AVAILABLE: "mint",
  OCCUPIED: "sun",
  RESERVED: "lavender",
  DINE_IN: "violet",
  TAKEAWAY: "lavender",
  QR: "sun",
  KIOSK: "olive",
  GOFOOD: "mint",
  GRABFOOD: "mint",
  SHOPEEFOOD: "olive",
};

export function badgeTone(status: string): Tone {
  return STATUS_TONE[status] || "neutral";
}

export function ChipLink({ href, active, children }: { href: string; active?: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all duration-500 ${
        active ? "bg-violet text-white" : "bg-white/70 text-ink/60 hover:bg-violet-soft hover:text-violet"
      }`}
    >
      {children}
    </Link>
  );
}
