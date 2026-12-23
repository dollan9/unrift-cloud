import Link from "next/link";
import { DateNav } from "@/components/home/DateNav";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import { swrFetch } from "@/lib/adapter/cache";
import { appTimezone } from "@/lib/auth/config";
import { formatDayLabel, formatTime, isValidDateKey, todayKey } from "@/lib/format/time";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const timezone = appTimezone();
  const today = todayKey(timezone);
  const params = await searchParams;
  const requested = Array.isArray(params.date) ? params.date[0] : params.date;
  const date = requested && isValidDateKey(requested) && requested <= today ? requested : today;

  const store = getWorkspaceStore();
  const [tasksRes, eventsRes, intelRes, assistantsRes, handoffsRes, adapterRes] = await Promise.allSettled([
    store.listTasks(),
    store.listEvents(30),
    store.listIntelligence(),
    store.listAssistants(),
    store.listHandoffs(),
    (async () => {
      const adapter = getAdapter();
      const healthRes = await swrFetch("adapter:health", () => adapter.health(), {
        ttlMs: 30_000,
        coldTimeoutMs: 1200,
      });
      const health = healthRes.value;
      if (!health || health.status !== "connected") {
        return { overview: null, error: healthRes.error ?? health?.message ?? "Storage adapter warming" };
      }
      const ovRes = await swrFetch(`adapter:overview:${date}`, () => adapter.getOverview(date), {
        ttlMs: 60_000,
        coldTimeoutMs: 1200,
      });
      return { overview: ovRes.value, error: ovRes.error };
    })(),
  ]);

  const tasks = tasksRes.status === "fulfilled" ? tasksRes.value : [];
  const events = eventsRes.status === "fulfilled" ? eventsRes.value : [];
  const intel = intelRes.status === "fulfilled" ? intelRes.value : [];
  const assistants = assistantsRes.status === "fulfilled" ? assistantsRes.value : [];
  const handoffs = handoffsRes.status === "fulfilled" ? handoffsRes.value : [];
  const adapterInfo =
    adapterRes.status === "fulfilled"
      ? adapterRes.value
      : { overview: null, error: adapterRes.reason instanceof Error ? adapterRes.reason.message : "Overview unavailable" };

  const dueToday = tasks.filter((t) => t.dueDate && t.dueDate.startsWith(date));
  const planned = tasks.filter((t) => t.status === "ready" || t.status === "in_progress" || t.status === "review");
  const completed = tasks.filter((t) => t.completedAt && t.completedAt.startsWith(date));
  const dayEvents = events.filter((e) => e.at.startsWith(date));
  const decisions = intel.filter((i) => i.kind === "decision").slice(0, 6);
  const newIntel = intel.filter((i) => i.createdAt.startsWith(date)).slice(0, 6);

  return (
    <>
      <PageHeader title={date === today ? "Today" : formatDayLabel(date, timezone)} subtitle={formatDayLabel(date, timezone)}>
        <DateNav date={date} today={today} timezone={timezone} />
        <Link href="/tasks?new=1" className="btn btn-primary btn-sm">
          <Icon name="plus" size={13} />
          Add task
        </Link>
      </PageHeader>
      <div className="page-body">
        {adapterInfo.error ? (
          <div className="ws-banner" role="status">
            <div>
              <strong>Storage overview unavailable:</strong> {adapterInfo.error}. Today&apos;s workspace panel loaded independently without blocking.
            </div>
            <Link href="/settings#connection" className="btn btn-secondary btn-sm">Health</Link>
          </div>
        ) : null}

        <div className="ws-grid-4" style={{ marginBottom: 14 }}>
          <div className="ws-kpi">
            <span className="ws-kpi-label">Due on {date}</span>
            <span className="ws-kpi-value">{dueToday.length}</span>
          </div>
          <div className="ws-kpi">
            <span className="ws-kpi-label">Planned / active</span>
            <span className="ws-kpi-value">{planned.length}</span>
          </div>
          <div className="ws-kpi">
            <span className="ws-kpi-label">Completed today</span>
            <span className="ws-kpi-value">{completed.length}</span>
          </div>
          <div className="ws-kpi">
            <span className="ws-kpi-label">Events recorded</span>
            <span className="ws-kpi-value">{dayEvents.length}</span>
          </div>
        </div>

        <div className="ws-grid-2" style={{ marginBottom: 14 }}>
          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="tasks" size={14} /> Planned & Active Work</h2>
              <Link href="/tasks" className="btn btn-secondary btn-sm">Open board</Link>
            </div>
            {planned.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No active tasks right now.</p>
            ) : (
              planned.slice(0, 8).map((t) => (
                <div key={t.id} className="health-row">
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 12.5 }}>{t.key} · {t.title}</div>
                    <div style={{ fontSize: 11, color: "var(--text-faint)" }}>
                      {t.priority} priority {t.claim ? `· claimed by ${t.claim.assistantName}` : ""}
                    </div>
                  </div>
                  <span className="pill">{t.status.replace("_", " ")}</span>
                </div>
              ))
            )}
          </section>

          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="ai" size={14} /> Assistant Assignments & Handoffs</h2>
              <Link href="/ai" className="btn btn-secondary btn-sm">AI Center</Link>
            </div>
            {assistants.length === 0 && handoffs.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>
                No assistants registered or handoffs recorded yet.
              </p>
            ) : (
              <>
                {assistants.slice(0, 4).map((a) => (
                  <div key={a.id} className="health-row">
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 12.5 }}>{a.name}</div>
                      <div style={{ fontSize: 11, color: "var(--text-faint)" }}>{a.host} · {a.integrationType}</div>
                    </div>
                    <span className="pill">{a.status}</span>
                  </div>
                ))}
                {handoffs.slice(0, 3).map((h) => (
                  <div key={h.id} className="health-row">
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 12.5 }}>Handoff v{h.version} · {h.sourceAssistant}</div>
                      <div style={{ fontSize: 11, color: "var(--text-faint)" }}>{h.currentState.slice(0, 80)}</div>
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)" }}>{formatTime(h.createdAt, timezone)}</span>
                  </div>
                ))}
              </>
            )}
          </section>
        </div>

        <div className="ws-grid-2">
          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="shield" size={14} /> Recent Decisions & New Knowledge</h2>
              <Link href="/knowledge" className="btn btn-secondary btn-sm">Knowledge</Link>
            </div>
            {decisions.length === 0 && newIntel.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>Nothing recorded for this day.</p>
            ) : (
              [...decisions, ...newIntel].slice(0, 6).map((d) => (
                <div key={d.id} className="health-row">
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 12.5 }}>{d.title}</div>
                    <div style={{ fontSize: 11, color: "var(--text-faint)" }}>{d.kind} · {d.verification}</div>
                  </div>
                  <span className="pill">{d.scope}</span>
                </div>
              ))
            )}
          </section>

          <section className="ws-card">
            <div className="ws-card-head">
              <h2 className="ws-card-title"><Icon name="activity" size={14} /> Day Event Feed</h2>
              <Link href="/audit" className="btn btn-secondary btn-sm">Audit log</Link>
            </div>
            {dayEvents.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--text-faint)", margin: 0 }}>No events logged on {date}.</p>
            ) : (
              dayEvents.slice(0, 8).map((ev) => (
                <div key={ev.id} className="health-row">
                  <span className="mono" style={{ fontSize: 11.5 }}>{ev.type}</span>
                  <span className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)" }}>{formatTime(ev.at, timezone)}</span>
                </div>
              ))
            )}
          </section>
        </div>
      </div>
    </>
  );
}
