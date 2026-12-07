import { Icon } from "@/components/ui/Icon";
import type { ActivityItem, DayOverview } from "@/lib/adapter/types";
import { formatBytes } from "@/lib/format/bytes";
import { formatDateOnly, formatTime } from "@/lib/format/time";

function activityItems(overview: DayOverview) {
  return [...overview.activity.unverified, ...overview.activity.verified]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 6);
}

function ActivityRow({ item, timezone }: { item: ActivityItem; timezone: string }) {
  return (
    <div className="activity-row">
      <span
        className={`activity-mark ${item.verified ? "ok" : "review"}`}
        title={item.verified ? "Verified" : "Needs review"}
      >
        <Icon name={item.verified ? "check" : "alert"} size={13} />
      </span>
      <span className="activity-title">{item.title}</span>
      <span className="activity-time tabular">{formatTime(item.at, timezone)}</span>
    </div>
  );
}

export function HomeView({ overview, timezone }: { overview: DayOverview; timezone: string }) {
  const { metrics } = overview;
  const activity = activityItems(overview);

  return (
    <div className="overview">
      <div className="stat-row">
        <div className="stat">
          <span>Projects</span>
          <strong className="tabular">{metrics.projects}</strong>
        </div>
        <div className="stat">
          <span>Agents</span>
          <strong className="tabular">{metrics.activeAgents}</strong>
        </div>
        <div className="stat">
          <span>Completed</span>
          <strong className="tabular">{metrics.completed}</strong>
        </div>
        <div className="stat">
          <span>Data added</span>
          <strong className="tabular">{formatBytes(metrics.dataAddedBytes, 1)}</strong>
        </div>
      </div>

      <section className="section">
        <div className="section-head">
          <h2>Activity</h2>
          <span className="section-meta">{activity.length}</span>
        </div>
        {activity.length ? (
          <div className="activity-list">
            {activity.map((item) => (
              <ActivityRow key={item.id} item={item} timezone={timezone} />
            ))}
          </div>
        ) : (
          <p className="empty-line">Nothing today.</p>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Projects</h2>
          <span className="section-meta">{overview.projects.length}</span>
        </div>
        <div className="project-list">
          {overview.projects.slice(0, 6).map((project) => (
            <div className="project-row" key={project.id}>
              <span
                className={`project-dot ${project.status}`}
                title={project.status === "active" ? "Active" : "Paused"}
              />
              <span className="project-name">{project.name}</span>
              <span className="project-date">{formatDateOnly(project.updatedAt, timezone).replace(/\s\d{4}$/, "")}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
