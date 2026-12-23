import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { getWorkspaceStore } from "@/lib/workspace";
import { resolvePrincipal } from "@/lib/workspace/http";
import { AppShell } from "@/components/shell/AppShell";

export const dynamic = "force-dynamic";

/**
 * Zero blocking external network calls in PanelLayout!
 * Accepts either a human owner session (`unrift_session`) or a verified isolated
 * autonomous agent browser session (`unrift_agent_session` — never exposes owner email).
 */
export default async function PanelLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getCurrentSession();
  const principal = session ? null : await resolvePrincipal().catch(() => null);
  if (!session && !principal) redirect("/login");
  const config = getAuthConfig();
  const store = getWorkspaceStore();
  const [approvals, syncState] = await Promise.all([
    session ? store.listApprovals().catch(() => []) : Promise.resolve([]),
    session ? store.getSyncState(0, { headOnly: false }).catch(() => ({ conflicts: [] })) : Promise.resolve({ conflicts: [] }),
  ]);
  const pendingApprovals = approvals.filter((a) => a.status === "pending").length;
  const openConflicts = syncState.conflicts.filter((c) => !c.resolved).length;
  const inboxCount = pendingApprovals + openConflicts;

  return (
    <AppShell
      systemHealth={{
        overall: "healthy",
        components: [],
        checkedAt: new Date().toISOString(),
      }}
      account={
        session
          ? {
              name: config?.accountName ?? "Owner",
              email: config?.accountEmail ?? "",
            }
          : {
              name: principal?.name ?? "Autonomous Agent",
              email: "Agent AI session",
            }
      }
      version="2.0.0"
      pendingApprovals={pendingApprovals}
      inboxCount={inboxCount}
    >
      {children}
    </AppShell>
  );
}
