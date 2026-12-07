"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Icon } from "@/components/ui/Icon";
import { formatShortDay, shiftDateKey } from "@/lib/format/time";

export function DateNav({
  date,
  today,
  timezone,
}: {
  date: string;
  today: string;
  timezone: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const isToday = date === today;
  const prev = shiftDateKey(date, -1);
  const next = shiftDateKey(date, 1);

  function go(target: string) {
    startTransition(() => {
      router.push(`/?date=${target}`, { scroll: false });
    });
  }

  return (
    <div className="inline-actions">
      {!isToday ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(today)}>
          <Icon name="clock" size={13} />
          Today
        </button>
      ) : null}
      <div className="date-nav" aria-label="Date navigation">
        <button
          type="button"
          className="nav-arrow"
          onClick={() => go(prev)}
          aria-label="Previous day"
        >
          <Icon name="chevron-left" size={14} />
        </button>
        <label className="date-display">
          {pending ? <span className="spinner" style={{ width: 11, height: 11 }} /> : null}
          <span>
            {formatShortDay(date, timezone)}
            {isToday ? <span className="today-chip" style={{ marginLeft: 7 }}>Today</span> : null}
          </span>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(event) => {
              if (event.target.value) go(event.target.value);
            }}
            aria-label="Choose a date"
          />
        </label>
        <button
          type="button"
          className="nav-arrow"
          onClick={() => go(next)}
          disabled={isToday}
          aria-label="Next day"
        >
          <Icon name="chevron-right" size={14} />
        </button>
      </div>
    </div>
  );
}
