import Link from "next/link";
import { DateNav } from "@/components/home/DateNav";
import { HomeDisconnected } from "@/components/home/HomeDisconnected";
import { HomeView } from "@/components/home/HomeView";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import type { AdapterHealth, DayOverview } from "@/lib/adapter/types";
import { appTimezone } from "@/lib/auth/config";
import { formatDayLabel, formatTime, isValidDateKey, todayKey } from "@/lib/format/time";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const timezone = appTimezone();
  const today = todayKey(timezone);
  const params = await searchParams;
  const requested = Array.isArray(params.date) ? params.date[0] : params.date;
  const date = requested && isValidDateKey(requested) && requested <= today ? requested : today;

  const adapter = getAdapter();
  let health: AdapterHealth;
  let overview: DayOverview | null = null;

  try {
    health = await adapter.health();
    if (health.status === "connected") {
      overview = await adapter.getOverview(date);
    }
  } catch (error) {
    health = {
      status: "disconnected",
      mode: "unconfigured",
      protocolVersion: "1.0",
      endpointLabel: null,
      latencyMs: null,
      lastHandshakeAt: null,
      sse: "disconnected",
      message: error instanceof Error ? error.message : "The Unrift handshake failed.",
      capabilities: {
        overview: false,
        storage: false,
        explorer: false,
        downloads: false,
        backups: false,
        restore: false,
        integrity: false,
        pairing: false,
        devices: false,
        policy: false,
        events: false,
      },
    };
  }

  const isToday = date === today;

  if (!overview) {
    return (
      <>
        <PageHeader
          eyebrow="Daily overview"
          title="Not connected"
          subtitle="No Unrift instance is linked to this panel yet. Nothing is simulated."
        >
          <Link href="/settings#connection" className="btn btn-secondary btn-sm">
            Connection settings
          </Link>
        </PageHeader>
        <div className="page-body">
          <HomeDisconnected health={health} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Daily overview"
        title={isToday ? "Today" : formatDayLabel(date, timezone)}
        subtitle={
          <>
            {formatDayLabel(date, timezone)} · {timezone} · Updated {formatTime(overview.generatedAt, timezone)}
          </>
        }
      >
        <DateNav date={date} today={today} timezone={timezone} />
      </PageHeader>
      <div className="page-body">
        <HomeView overview={overview} health={health} timezone={timezone} />
      </div>
    </>
  );
}
