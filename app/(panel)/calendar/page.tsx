import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const store = getWorkspaceStore();
  const [tasks, milestones] = await Promise.all([store.listTasks(), store.listMilestones()]);
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => {
    const day = i + 1;
    const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return {
      day,
      key,
      tasks: tasks.filter((t) => t.dueDate && t.dueDate.startsWith(key)),
      milestones: milestones.filter((m) => m.dueDate && m.dueDate.startsWith(key)),
    };
  });

  return (
    <>
      <PageHeader title="Calendar" subtitle={`${year}-${String(month + 1).padStart(2, "0")} · Tasks & milestones`} />
      <div className="page-body">
        <div className="ws-calendar">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div key={d} className="ws-cal-head">{d}</div>
          ))}
          {days.map((d) => (
            <div key={d.key} className="ws-cal-cell">
              <span className="ws-cal-day">{d.day}</span>
              {d.tasks.map((t) => (
                <span key={t.id} className="pill" style={{ fontSize: 10 }}>{t.key} {t.title.slice(0, 14)}</span>
              ))}
              {d.milestones.map((m) => (
                <span key={m.id} className="pill pill-accent" style={{ fontSize: 10 }}>{m.title.slice(0, 16)}</span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
