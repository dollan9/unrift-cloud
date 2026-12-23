import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { getWorkspaceStore } from "@/lib/workspace";
import { getSystemHealth } from "@/lib/workspace/health";
import { AppShell } from "@/components/shell/AppShell";

export const dynamic = "force-dynamic";

export default async function PanelLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  const config = getAuthConfig();
  const [systemHealth, approvals] = await Promise.all([
    getSystemHealth().catch(() => ({
      overall: "degraded" as const,
      components: [],
      checkedAt: new Date().toISOString(),
    })),
    getWorkspaceStore().listApprovals().catch(() => []),
  ]);
  const pendingApprovals = approvals.filter((a) => a.status === "pending").length;

  return (
    <AppShell
      systemHealth={systemHealth}
      account={{
        name: config?.accountName ?? "Owner",
        email: config?.accountEmail ?? "",
      }}
      version="2.0.0"
      pendingApprovals={pendingApprovals}
    >
      {children}
    </AppShell>
  );
}
