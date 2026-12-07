import { DateNav } from "@/components/home/DateNav";
import { HomeDisconnected } from "@/components/home/HomeDisconnected";
import { HomeView } from "@/components/home/HomeView";
import { LoadError } from "@/components/ui/LoadError";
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
  let loadError: string | null = null;

  try {
    health = await adapter.health();
    if (health.status === "connected") {
      try {
        overview = await adapter.getOverview(date);
      } catch (error) {
        loadError =
          error instanceof Error ? error.message : "The overview could not be loaded.";
      }
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : "The Unrift handshake failed.";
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
          title="Today"
          subtitle={formatDayLabel(date, timezone)}
        />
        <div className="page-body">
          {health.status === "connected" ? (
            <LoadError
              title="Today could not be loaded"
              lead="The adapter is connected, but this day's overview failed."
              message={loadError}
              retryHref={`/?date=${encodeURIComponent(date)}`}
            />
          ) : (
            <HomeDisconnected />
          )}
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={isToday ? "Today" : formatDayLabel(date, timezone)}
        subtitle={
          <>
            {formatDayLabel(date, timezone)} · {formatTime(overview.generatedAt, timezone)}
          </>
        }
      >
        {health.mode === "mock" ? <span className="badge">Mock</span> : null}
        <DateNav date={date} today={today} timezone={timezone} />
      </PageHeader>
      <div className="page-body">
        <HomeView overview={overview} timezone={timezone} />
      </div>
    </>
  );
}
