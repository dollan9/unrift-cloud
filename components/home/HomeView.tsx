import Link from "next/link";
import {
  EmptyState,
  StatusDot,
} from "@/components/ui/PageHeader";
import { Icon, type IconName } from "@/components/ui/Icon";
import type {
  AdapterHealth,
  ActivityItem,
  DayOverview,
  KnowledgeItem,
} from "@/lib/adapter/types";
import { formatBytes } from "@/lib/format/bytes";
import {
  formatDateTime,
  formatTime,
  relativeTime,
} from "@/lib/format/time";

const ACTIVITY_ICON: Record<ActivityItem["kind"], IconName> = {
  work: "activity",
  change: "refresh",
  knowledge: "storage",
  lesson: "shield",
  decision: "check",
};

const KNOWLEDGE_LABEL: Record<KnowledgeItem["kind"], string> = {
  knowledge: "Knowledge",
  lesson: "Lesson",
  decision: "Decision",
  change: "Change",
};

function SectionCard({
  title,
  sub,
  badge,
  children,
  className,
}: {
  title: string;
  sub?: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className ?? ""}`}>
      <header className="card-head">
        <div className="card-heading">
          <h2 className="card-title">{title}</h2>
          {sub ? <p className="card-sub">{sub}</p> : null}
        </div>
        {badge ? <div className="card-actions">{badge}</div> : null}
      </header>
      {children}
    </section>
  );
}

function ActivityList({
  items,
  verified,
  timezone,
}: {
  items: ActivityItem[];
  verified: boolean;
  timezone: string;
}) {
  if (!items.length) {
    return (
      <div className="list-empty">
        <strong>{verified ? "Nothing verified yet" : "No unverified work"}</strong>
        {verified
          ? "Verified activity from this date will appear here."
          : "Agent activity waiting for review will be listed separately."}
      </div>
    );
  }
  return (
    <div className="row-list">
      {items.map((item) => (
        <div className="row-item" key={item.id}>
          <div className={`row-icon ${verified ? "success" : "unverified"}`}>
            <Icon
              name={verified ? "check" : ACTIVITY_ICON[item.kind]}
              size={12}
              strokeWidth={verified ? 2 : 1.6}
            />
          </div>
          <div className="row-main">
            <div className="row-title">{item.title}</div>
            <div className="row-detail">
              {item.detail ?? "No detail recorded"}
              {item.actor ? ` · ${item.actor}` : ""}
            </div>
          </div>
          <div className="row-side">
            <span className="row-time">{formatTime(item.at, timezone)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function KnowledgeRow({ item, timezone }: { item: KnowledgeItem; timezone: string }) {
  return (
    <div className="row-item knowledge-row">
      <div className="row-icon">
        <Icon name="storage" size={12} />
      </div>
      <div className="row-main">
        <div className="row-title">{item.title}</div>
        <div className="row-detail">{item.summary}</div>
      </div>
      <div className="row-side">
        <span className={`badge ${item.verified ? "badge-verified" : "badge-unverified"}`}>
          {item.verified ? <Icon name="check" size={10} /> : null}
          {KNOWLEDGE_LABEL[item.kind]}
        </span>
        <span className="row-time">{formatTime(item.at, timezone)}</span>
      </div>
    </div>
  );
}

export function HomeView({
  overview,
  health,
  timezone,
}: {
  overview: DayOverview;
  health: AdapterHealth;
  timezone: string;
}) {
  const { metrics } = overview;
  const usedPct = overview.storage
    ? Math.round((overview.storage.usedBytes / overview.storage.totalBytes) * 100)
    : null;

  return (
    <>
      {health.mode === "mock" ? (
        <div className="callout">
          <div className="callout-icon">
            <Icon name="alert" size={15} />
          </div>
          <div className="callout-main">
            <div className="callout-title">Test environment</div>
            <div className="callout-text">
              This workspace is running the isolated mock adapter. Every project,
              agent and object below is synthetic test data — not production data.
            </div>
          </div>
          <span className="badge badge-warning">Mock adapter</span>
        </div>
      ) : null}

      <div className="home-grid">
        <div className="home-main">
          <section className="card">
            <div className="metric-grid">
              <div className="metric">
                <div className="metric-label">Projects</div>
                <div className="metric-value">{metrics.projects}</div>
                <div className="metric-meta">
                  {overview.projects.filter((p) => p.status === "active").length} active ·{" "}
                  {overview.projects.filter((p) => p.status === "paused").length} paused
                </div>
              </div>
              <div className="metric">
                <div className="metric-label">Active agents</div>
                <div className="metric-value">{metrics.activeAgents}</div>
                <div className="metric-meta">
                  {overview.agents.length} registered ·{" "}
                  {overview.agents.filter((a) => a.status === "idle").length} idle
                </div>
              </div>
              <div className="metric">
                <div className="metric-label">Completed</div>
                <div className="metric-value">{metrics.completed}</div>
                <div className="metric-meta">verified items today</div>
              </div>
              <div className="metric">
                <div className="metric-label">Data added</div>
                <div className="metric-value">
                  {formatBytes(metrics.dataAddedBytes, 1)}
                </div>
                <div className="metric-meta">{metrics.filesAdded} objects landed today</div>
              </div>
            </div>
          </section>

          <div className="split-grid">
            <SectionCard
              title="Verified work"
              sub="Checked against source or operator-confirmed"
              badge={
                <span className="badge badge-verified">
                  <Icon name="check" size={10} />
                  {overview.activity.verified.length}
                </span>
              }
            >
              <ActivityList
                items={overview.activity.verified}
                verified
                timezone={timezone}
              />
            </SectionCard>

            <SectionCard
              title="Unverified"
              sub="Agent claims and work awaiting review"
              badge={
                <span className="badge badge-unverified">
                  {overview.activity.unverified.length}
                </span>
              }
            >
              <ActivityList
                items={overview.activity.unverified}
                verified={false}
                timezone={timezone}
              />
            </SectionCard>
          </div>

          <div className="split-grid">
            <SectionCard
              title="Projects"
              sub="Recently touched in this workspace"
              badge={<span className="badge">{overview.projects.length}</span>}
            >
              <div className="row-list">
                {overview.projects.slice(0, 5).map((project) => (
                  <div className="row-item" key={project.id}>
                    <div className="row-icon">
                      <Icon name="folder" size={12} />
                    </div>
                    <div className="row-main">
                      <div className="row-title">{project.name}</div>
                      <div className="row-detail">
                        Updated {formatDateTime(project.updatedAt, timezone)}
                      </div>
                    </div>
                    <div className="row-side">
                      <span className="status-line">
                        <span className="badge">
                          {project.status.charAt(0).toUpperCase() + project.status.slice(1)}
                        </span>
                        <span
                          className={`dot ${project.verified ? "dot-success" : "dot-muted"}`}
                          title={project.verified ? "Verified" : "Unverified"}
                        />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              {overview.projects.length > 5 ? (
                <div className="card-foot">
                  +{overview.projects.length - 5} more projects in this workspace
                </div>
              ) : null}
            </SectionCard>

            <SectionCard
              title="Knowledge & decisions"
              sub="New knowledge, lessons, changes and decisions"
              badge={<span className="badge">{overview.knowledge.length}</span>}
            >
              {overview.knowledge.length ? (
                <div className="row-list">
                  {overview.knowledge.map((item) => (
                    <KnowledgeRow key={item.id} item={item} timezone={timezone} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  compact
                  icon="storage"
                  title="Nothing recorded"
                  text="New knowledge, lessons and decisions for this date will appear here."
                />
              )}
            </SectionCard>
          </div>
        </div>

        <aside className="home-rail">
          <SectionCard
            title="Connection"
            badge={
              <span className="status-line">
                <StatusDot status={health.status} />
                {health.status === "connected" ? "Healthy" : "Offline"}
              </span>
            }
          >
            <div className="card-body" style={{ paddingTop: 10 }}>
              <div className="kv">
                <div className="kv-row">
                  <span className="kv-key">Mode</span>
                  <span className="kv-value">
                    {health.mode === "mock" ? "Mock · isolated" : health.mode === "live" ? "Live" : "Unconfigured"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Endpoint</span>
                  <span className="kv-value mono" style={{ fontSize: 10.5 }}>
                    {health.endpointLabel ?? "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Latency</span>
                  <span className="kv-value">{health.latencyMs ? `${health.latencyMs} ms` : "—"}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Event stream</span>
                  <span className="kv-value">
                    {health.sse === "connected" ? "Connected" : health.sse === "idle" ? "Idle" : "Disconnected"}
                  </span>
                </div>
              </div>
            </div>
            <div className="card-foot">
              <Link href="/settings#connection" className="btn btn-ghost btn-sm">
                Manage connection
                <Icon name="chevron-right" size={12} />
              </Link>
            </div>
          </SectionCard>

          <SectionCard
            title="Backup health"
            badge={
              <span
                className={`badge ${
                  overview.health.backup.status === "healthy"
                    ? "badge-success"
                    : overview.health.backup.status === "warning"
                      ? "badge-warning"
                      : "badge"
                }`}
              >
                {overview.health.backup.status}
              </span>
            }
          >
            <div className="card-body" style={{ paddingTop: 10 }}>
              <div className="kv">
                <div className="kv-row">
                  <span className="kv-key">Last run</span>
                  <span className="kv-value">
                    {overview.health.backup.lastRunAt
                      ? relativeTime(overview.health.backup.lastRunAt)
                      : "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Next run</span>
                  <span className="kv-value">
                    {overview.health.backup.nextRunAt
                      ? formatDateTime(overview.health.backup.nextRunAt, timezone)
                      : "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Snapshot size</span>
                  <span className="kv-value">{formatBytes(overview.health.backup.sizeBytes)}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Integrity</span>
                  <span className="kv-value">
                    {overview.health.backup.integrity === "verified" ? (
                      <span className="badge badge-verified">Verified</span>
                    ) : (
                      <span className="badge badge-unverified">
                        {overview.health.backup.integrity}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            </div>
            <div className="card-foot">
              <Link href="/storage#backups" className="btn btn-ghost btn-sm">
                Backup history
                <Icon name="chevron-right" size={12} />
              </Link>
            </div>
          </SectionCard>

          <SectionCard
            title="Storage"
            badge={usedPct !== null ? <span className="badge">{usedPct}% used</span> : null}
          >
            <div className="card-body">
              {overview.storage ? (
                <>
                  <div className="flex-between" style={{ marginBottom: 8 }}>
                    <span className="text-strong tabular">
                      {formatBytes(overview.storage.usedBytes)}
                    </span>
                    <span className="meta">of {formatBytes(overview.storage.totalBytes)}</span>
                  </div>
                  <div className="meter">
                    <div
                      className={`meter-fill ${usedPct && usedPct > 85 ? "warning" : ""}`}
                      style={{ width: `${usedPct ?? 0}%` }}
                    />
                  </div>
                  <div className="meter-legend">
                    <span>{formatBytes(overview.storage.totalBytes - overview.storage.usedBytes)} free</span>
                    <span>{usedPct}%</span>
                  </div>
                </>
              ) : (
                <EmptyState compact icon="storage" title="Storage not connected" />
              )}
            </div>
            <div className="card-foot">
              <Link href="/storage" className="btn btn-ghost btn-sm">
                Open storage
                <Icon name="chevron-right" size={12} />
              </Link>
            </div>
          </SectionCard>
        </aside>
      </div>
    </>
  );
}
