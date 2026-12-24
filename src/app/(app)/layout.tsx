import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getBranchContext } from "@/lib/branch";
import AppShell from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSession();
  if (!user) redirect("/login");
  const { accessible, active } = await getBranchContext(user);
  return (
    <AppShell user={{ id: user.id, name: user.name, role: user.role, branchId: user.branchId }} branches={accessible} activeBranchId={active.id}>
      {children}
    </AppShell>
  );
}
