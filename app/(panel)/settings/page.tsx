import { cookies } from "next/headers";
import { SettingsView } from "@/components/settings/SettingsView";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import type { AdapterHealth, BackupPolicy, Device } from "@/lib/adapter/types";
import { appTimezone, getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { THEME_COOKIE, normalizeTheme } from "@/lib/theme";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const [session, config, store] = await Promise.all([
    getCurrentSession(),
    Promise.resolve(getAuthConfig()),
    cookies(),
  ]);
  const timezone = appTimezone();
  const theme = normalizeTheme(store.get(THEME_COOKIE)?.value);

  const adapter = getAdapter();
  let health: AdapterHealth;
  let policy: BackupPolicy | null = null;
  let devices: Device[] = [];

  try {
    health = await adapter.health();
    if (health.status === "connected") {
      const [nextPolicy, nextDevices] = await Promise.all([
        adapter.getPolicy(),
        adapter.listDevices(),
      ]);
      policy = nextPolicy;
      devices = nextDevices;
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

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Settings"
        subtitle="Connection, devices, backups and the single operator account."
      >
        <span className="badge badge-mono">{timezone}</span>
        <span className="badge">v1.0.0</span>
      </PageHeader>
      <div className="page-body">
        <SettingsView
          health={health}
          account={{
            name: config?.accountName ?? "Owner",
            email: config?.accountEmail ?? "owner@unrift.local",
          }}
          session={
            session
              ? { sid: session.payload.sid, iat: session.payload.iat, exp: session.payload.exp }
              : { sid: "unknown", iat: 0, exp: 0 }
          }
          timezone={timezone}
          theme={theme}
          policy={policy}
          devices={devices}
        />
      </div>
    </>
  );
}
