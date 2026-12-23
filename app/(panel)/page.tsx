import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import { swrFetch } from "@/lib/adapter/cache";
import { appTimezone } from "@/lib/auth/config";
import { formatBytes } from "@/lib/format/bytes";
import { formatDayLabel, formatTime, todayKey } from "@/lib/format/time";
import { getWorkspaceStore } from "@/lib/workspace";
import { getSystemHealth } from "@/lib/workspace/health";

export const dynamic = "force-dynamic";

function pillClass(status: string): string {
  if (status === "healthy" || status === "done" || status === "verified" || status === "active") return "pill pill-success";
  if (status === "degraded" || status === "in_progress" || status === "review" || status === "waiting") return "pill pill-warning";
  if (status === "unavailable" || status === "blocked") return "pill pill-danger";
  return "pill";
}

export default async function HomePage() {
  const timezone = appTimezone();
  const today = todayKey(timezone);
  const store = getWorkspaceStore();

  // Independent parallel loads — one slow/failing upstream never kills Home!
  const [wsHealthRes, projectsRes, tasksRes, approvalsRes, intelRes, handoffsRes, sysHealthRes, adapterRes] =
    await Promise.allSettled([
      store.health(),
      store.listProjects(),
      store.listTasks(),
      store.listApprovals(),
      store.listIntelligence(),
      store.listHandoffs(),
      getSystemHealth(),
      (async () => {
        const adapter = getAdapter();
        const healthRes = await swrFetch("adapter:health", () => adapter.health(), {
          ttlMs: 30_000,
          coldTimeoutMs: 2500,
        });
        const health = healthRes.value;
        if (!health || health.status !== "connected") {
          return { health, overview: null, error: healthRes.error ?? health?.message ?? "Storage adapter warming" };
        }
        const ovRes = await swrFetch(`adapter:overview:${today}`, () => adapter.getOverview(today), {
          ttlMs: 60_000,
          coldTimeoutMs: 2500,
        });
        return { health, overview: ovRes.value, error: ovRes.error };
      })(),
    ]);

  const wsHealth = wsHealthRes.status === "fulfilled" ? wsHealthRes.value : null;
  const projects = projectsRes.status === "fulfilled" ? projectsRes.value : [];
  const tasks = tasksRes.status === "fulfilled" ? tasksRes.value : [];
  const approvals = approvalsRes.status === "fulfilled" ? approvalsRes.value : [];
  const intel = intelRes.status === "fulfilled" ? intelRes.value : [];
  const handoffs = handoffsRes.status === "fulfilled" ? handoffsRes.value : [];
  const sysHealth = sysHealthRes.status === "fulfilled" ? sysHealthRes.value : null;

  const adapterData =
    adapterRes.status === "fulfilled"
      ? adapterRes.value
      : {
          health: null,
          overview: null,
          error: adapterRes.reason instanceof Error ? adapterRes.reason.message : "Storage adapter overview unavailable",
        };

  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const blockedTasks = tasks.filter((t) => t.status === "blocked");
  const inProgressTasks = tasks.filter((t) => t.status === "in_progress");
  const completedTasks = tasks.filter((t) => t.status === "done" || t.status === "verified");
  const recentIntel = intel.slice(0, 5);

  return (
    <>
      <PageHeader title="Home" subtitle={formatDayLabel(today, timezone)}>
        <Link href="/today" className="btn btn-secondary btn-sm">
          <Icon name="calendar" size={13} />
          Today
        </Link>
        <Link href="/projects?new=1" className="btn btn-primary btn-sm">
          <Icon name="plus" size={13} />
          New project
        </Link>
      </PageHeader>

      <div className="page-body">
        {adapterData.error &&
        !adapterData.error.toLowerCase().includes("timed out") &&
        !adapterData.error.toLowerCase().includes("warming") ? (
          <div className="ws-banner" role="status">
            <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <Icon name="alert" size={15} />
              <div>
                <strong>Desktop bridge notice:</strong> {adapterData.error}. Workspace,
                projects, tasks, knowledge, and continuity remain fully available in Cloud.
              </div>
            </div>
            <Link href="/settings#connection" className="btn btn-secondary btn-sm">
              Inspect
            </Link>
          </div>
        ) : null}

        {wsHealth?.mode === "ephemeral" ? (
          <div className="ws-banner ws-banner-info" role="status">
            <div>
              <strong>Workspace persistence mode:</strong> Serverless ephemeral storage (<code>/tmp</code>).
              Set <code>UNRIFT_WORKSPACE_DIR</code> on a persistent host or deploy the updated adapter for durable storage across cold starts.
            </div>
            <Link href="/sync" className="btn btn-secondary btn-sm">
              Sync status
            </Link>
          </div>
        ) : null}

        <div className="ws-grid-4" style={{ marginBottom: 14 }}>
          <Link href="/projects" className="ws-kpi" style={{ textDecoration: "none" }}>
            <span className="ws-kpi-label">Active projects <Icon name="projects" size={13} /></span>
            <span className="ws-kpi-value">{projects.length}</span>
            <span className="ws-kpi-sub">{projects.filter((p) => p.favorite).length} pinned</span>
          </Link>
          <Link href="/tasks" className="ws-kpi" style={{ textDecoration: "none" }}>
            <span className="ws-kpi-label">Work in progress <Icon name="tasks" size={13} /></span>
            <span className="ws-kpi-value">{inProgressTasks.length}</span>
            <span className="ws-kpi-sub">{completedTasks.length} completed · {blockedTasks.length} blocked</span>
          </Link>
          <Link href="/automations" className="ws-kpi" style={{ textDecoration: "none" }}>
            <span className="ws-kpi-label">Pending approvals <Icon name="shield" size={13} /></span>
            <span className="ws-kpi-value">{pendingApprovals.length}</span>
            <span className="ws-kpi-sub">{handoffs.length} handoffs recorded</span>
          </Link>
          <Link href="/storage" className="ws-kpi" style={{ textDecoration: "none" }}>
            <span className="ws-kpi-label">Cloud storage <Icon name="drive" size={13} /></span>
            <span className="ws-kpi-value">
              {adapterData.overview?.storage
                ? formatBytes(adapterData.overview.storage.usedBytes, 1)
                : "—"}
            </span>
            <span className="ws-kpi-sub">
              {adapterData.overview?.storage
                ? `of ${formatBytes(adapterData.overview.storage.totalBytes, 0)}`
                : adapterData.error
                  ? "Storage unavailable"
                  : "Not connected"}
            </span>
          </Link>
        </div>

        <div className="ws-grid-2" style={{ marginBottom: 14 }}>
          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="projects" size={14} /> Active Projects</h2>
              <Link href="/projects" className="btn btn-secondary btn-sm">View all</Link>
            </div>
            {projects.length === 0 ? (
              <div className="ws-empty" style={{ padding: "20px 14px" }}>
                <h3>No projects yet</h3>
                <p>Create a project to organize work and give your AI team a shared starting point.</p>
                <Link href="/projects?new=1" className="btn btn-primary btn-sm">Create first project</Link>
              </div>
            ) : (
              <div className="ws-grid" style={{ gap: 6 }}>
                {projects.slice(0, 6).map((p) => (
                  <Link
                    key={p.id}
                    href={`/projects/${p.id}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "8px 10px",
                      borderRadius: "var(--radius-md)",
                      border: "1px solid var(--border-faint)",
                      textDecoration: "none",
                      color: "var(--text)",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 550, fontSize: 13 }}>{p.name}</div>
                      {p.objective ? (
                        <div style={{ fontSize: 11.5, color: "var(--text-faint)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {p.objective}
                        </div>
                      ) : null}
                    </div>
                    <span className={pillClass(p.status)}>{p.status}</span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="activity" size={14} /> Workspace health</h2>
              <Link href="/settings#connection" className="btn btn-secondary btn-sm">Details</Link>
            </div>
            {sysHealth ? (
              <div><div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 15 }}><span className={pillClass(sysHealth.components.some(c => c.status !== "healthy") ? "degraded" : "healthy")}><Icon name="activity" size={14} /> {sysHealth.components.some(c => c.status !== "healthy") ? `${sysHealth.components.filter(c => c.status !== "healthy").length} service(s) need attention` : "All services healthy"}</span></div>
              <p style={{ color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 14 }}>Keep track of connectivity, synchronization and storage in one place.</p>
              <details className="mkt-advanced"><summary>Check workspace services</summary><div>
                {sysHealth.components.map((c) => (
                  <div className="health-row" key={c.id}>
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 12.5 }}>{c.label}</div>
                      <div style={{ fontSize: 11, color: "var(--text-faint)" }}>{c.message}</div>
                    </div>
                    <span className={pillClass(c.status)}>
                      {c.latencyMs !== null ? `${c.status} · ${c.latencyMs}ms` : c.status}
                    </span>
                  </div>
                ))}
              </div></details></div>
            ) : (
              <p className="empty-line">Workspace health is currently unavailable.</p>
            )}
          </section>
        </div>

        <div className="ws-grid-2">
          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="alert" size={14} /> Needs attention</h2>
              <Link href="/tasks" className="btn btn-secondary btn-sm">Tasks</Link>
            </div>
            {blockedTasks.length === 0 && pendingApprovals.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>
                No blocked tasks or pending approvals.
              </p>
            ) : (
              <div className="ws-grid" style={{ gap: 6 }}>
                {pendingApprovals.slice(0, 4).map((a) => (
                  <div key={a.id} className="health-row">
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 12.5 }}>{a.title}</div>
                      <div style={{ fontSize: 11, color: "var(--text-faint)" }}>Approval · {a.riskLevel} risk · by {a.requestedBy}</div>
                    </div>
                    <Link href="/automations" className="btn btn-secondary btn-sm">Review</Link>
                  </div>
                ))}
                {blockedTasks.slice(0, 4).map((t) => (
                  <div key={t.id} className="health-row">
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 12.5 }}>{t.key} · {t.title}</div>
                      <div style={{ fontSize: 11, color: "var(--danger)" }}>{t.blockerReason || "Blocked"}</div>
                    </div>
                    <span className="pill pill-danger">blocked</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="brain" size={14} /> Recent Intelligence</h2>
              <Link href="/knowledge" className="btn btn-secondary btn-sm">Explore</Link>
            </div>
            {recentIntel.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>
                No permanent memory, rules, or verified solutions recorded yet.
              </p>
            ) : (
              <div className="ws-grid" style={{ gap: 6 }}>
                {recentIntel.map((item) => (
                  <div key={item.id} className="health-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 500, fontSize: 12.5 }}>{item.title}</div>
                      <div style={{ fontSize: 11, color: "var(--text-faint)" }}>
                        {item.kind} · {item.verification} · {formatTime(item.updatedAt, timezone)}
                      </div>
                    </div>
                    <span className={item.verification === "verified" ? "pill pill-success" : "pill"}>{item.kind}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
