import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";
import { getWorkspaceStore } from "@/lib/workspace";
import { OWNER_PRINCIPAL } from "@/lib/workspace/security";

export const metadata: Metadata = { title: "Inbox" };
export const dynamic = "force-dynamic";

interface InboxItem {
  id: string;
  kind: "approval" | "conflict" | "blocker" | "review" | "handoff";
  badge: string;
  badgeTone: "warning" | "danger" | "accent" | "neutral";
  title: string;
  description: string;
  timestamp: string;
  href: string;
}

export default async function InboxPage() {
  const store = getWorkspaceStore();
  const [approvals, syncState, tasks, projects] = await Promise.all([
    store.listApprovals().catch(() => []),
    store.getSyncState(0, { headOnly: false }).catch(() => ({ conflicts: [] })),
    store.listTasks({}, OWNER_PRINCIPAL).catch(() => []),
    store.listProjects(OWNER_PRINCIPAL).catch(() => []),
  ]);
  const conflicts = syncState.conflicts;

  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const items: InboxItem[] = [];

  for (const a of approvals.filter((x) => x.status === "pending")) {
    items.push({
      id: `apr_${a.id}`,
      kind: "approval",
      badge: "Approval",
      badgeTone: "warning",
      title: a.title || a.action,
      description: `Requested by ${a.requestedBy}${a.projectId ? ` · ${projectNames.get(a.projectId) ?? a.projectId}` : ""}`,
      timestamp: a.createdAt,
      href: "/automations",
    });
  }

  for (const c of conflicts.filter((x) => !x.resolved)) {
    items.push({
      id: `cnf_${c.id}`,
      kind: "conflict",
      badge: "Sync conflict",
      badgeTone: "danger",
      title: `${c.entityType} · ${c.entityId}`,
      description: `Divergent edit detected between devices or cloud — resolve safely before overwriting.`,
      timestamp: c.createdAt,
      href: "/sync",
    });
  }

  for (const t of tasks.filter((x) => x.status === "blocked")) {
    items.push({
      id: `blk_${t.id}`,
      kind: "blocker",
      badge: "Blocked",
      badgeTone: "danger",
      title: t.title,
      description: `${projectNames.get(t.projectId) ?? "Workspace"} · Task is blocked and waiting for resolution.`,
      timestamp: t.updatedAt,
      href: `/projects/${t.projectId}`,
    });
  }

  for (const t of tasks.filter((x) => x.status === "review")) {
    items.push({
      id: `rev_${t.id}`,
      kind: "review",
      badge: "Review",
      badgeTone: "accent",
      title: t.title,
      description: `${projectNames.get(t.projectId) ?? "Workspace"} · Awaiting verification or acceptance check.`,
      timestamp: t.updatedAt,
      href: `/projects/${t.projectId}`,
    });
  }

  items.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  const pendingApprovals = items.filter((i) => i.kind === "approval").length;
  const openConflicts = items.filter((i) => i.kind === "conflict").length;
  const blockedTasks = items.filter((i) => i.kind === "blocker").length;
  const reviews = items.filter((i) => i.kind === "review").length;

  return (
    <div className="page">
      <PageHeader
        title="Inbox"
        subtitle="Approvals, sync conflicts, blockers, and tasks waiting for your review."
      >
        <div style={{ display: "flex", gap: 8 }}>
          <Link href="/automations" className="btn btn-secondary btn-sm">
            Approvals ({pendingApprovals})
          </Link>
          <Link href="/sync" className="btn btn-secondary btn-sm">
            Conflicts ({openConflicts})
          </Link>
        </div>
      </PageHeader>

      <div className="ws-grid-4" style={{ marginBottom: 18 }}>
        <div className="ws-kpi">
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Pending approvals</span>
          <strong style={{ fontSize: 22 }}>{pendingApprovals}</strong>
        </div>
        <div className="ws-kpi">
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Sync conflicts</span>
          <strong style={{ fontSize: 22, color: openConflicts > 0 ? "var(--danger)" : "var(--text)" }}>
            {openConflicts}
          </strong>
        </div>
        <div className="ws-kpi">
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Blocked tasks</span>
          <strong style={{ fontSize: 22, color: blockedTasks > 0 ? "var(--warning)" : "var(--text)" }}>
            {blockedTasks}
          </strong>
        </div>
        <div className="ws-kpi">
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Awaiting review</span>
          <strong style={{ fontSize: 22 }}>{reviews}</strong>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="ws-card" style={{ padding: "40px 24px", textAlign: "center" }}>
          <div style={{ display: "inline-flex", padding: 12, borderRadius: 999, background: "var(--success-soft)", color: "var(--success)", marginBottom: 12 }}>
            <Icon name="circle-check" size={20} />
          </div>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Inbox is clear</h2>
          <p style={{ fontSize: 13, color: "var(--text-secondary)", maxWidth: 420, margin: "0 auto 16px" }}>
            No pending approvals, sync conflicts, blocked tasks, or review requests need your attention right now.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <Link href="/today" className="btn btn-secondary btn-sm">Open Today</Link>
            <Link href="/projects" className="btn btn-primary btn-sm">Browse Projects</Link>
          </div>
        </div>
      ) : (
        <div className="inbox-list">
          {items.map((item) => (
            <Link key={item.id} href={item.href} className="inbox-row">
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span
                    className={`ws-pill ${
                      item.badgeTone === "danger"
                        ? "ws-pill-danger"
                        : item.badgeTone === "warning"
                          ? "ws-pill-warning"
                          : item.badgeTone === "accent"
                            ? "ws-pill-accent"
                            : ""
                    }`}
                  >
                    {item.badge}
                  </span>
                  <span className="inbox-row-title">{item.title}</span>
                </div>
                <div className="inbox-row-desc">{item.description}</div>
              </div>
              <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                {new Date(item.timestamp).toLocaleDateString([], { month: "short", day: "numeric" })}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
