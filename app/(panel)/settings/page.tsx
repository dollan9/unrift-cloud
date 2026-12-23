import { cookies } from "next/headers";
import QRCode from "qrcode";
import { SettingsHub } from "@/components/settings/SettingsHub";
import { SettingsView } from "@/components/settings/SettingsView";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import type { AdapterHealth, BackupPolicy, Device } from "@/lib/adapter/types";
import { appTimezone, getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { totpUri } from "@/lib/auth/totp";
import { HIDRIVE_STATE_COOKIE, HIDRIVE_TOKEN_COOKIE } from "@/lib/hidrive/config";
import { getHiDriveStatus, parseHiDriveNotice } from "@/lib/hidrive/status";
import { THEME_COOKIE, normalizeTheme } from "@/lib/theme";
import { getSystemHealth } from "@/lib/workspace/health";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ hidrive?: string | string[] }>;
}) {
  const [session, config, store, params] = await Promise.all([
    getCurrentSession(),
    Promise.resolve(getAuthConfig()),
    cookies(),
    searchParams,
  ]);
  const timezone = appTimezone();
  const theme = normalizeTheme(store.get(THEME_COOKIE)?.value);
  const hidrive = await getHiDriveStatus({
    pending: Boolean(store.get(HIDRIVE_STATE_COOKIE)?.value),
    cookieValue: store.get(HIDRIVE_TOKEN_COOKIE)?.value,
  });

  const adapter = getAdapter();
  let health: AdapterHealth;
  let policy: BackupPolicy | null = null;
  let devices: Device[] = [];

  try {
    health = await adapter.health();
    if (health.status === "connected") {
      [policy, devices] = await Promise.all([
        adapter.getPolicy().catch(() => null),
        adapter.listDevices().catch(() => []),
      ]);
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

  const systemHealth = await getSystemHealth().catch(() => ({
    overall: "degraded" as const,
    components: [],
    checkedAt: new Date().toISOString(),
  }));

  const totpSetup = config
    ? {
        qrDataUrl: await QRCode.toDataURL(
          totpUri(config.totpSecret, config.accountEmail),
          { width: 192, margin: 1 },
        ),
        secret: "•••• •••• (configured in environment)",
      }
    : null;

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="System health, workspace policies, security, connected devices, and backup governance."
      />
      <div className="page-body">
        <SettingsHub systemHealth={systemHealth}>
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
            hidrive={hidrive}
            hidriveNotice={parseHiDriveNotice(params.hidrive)}
            totpSetup={totpSetup}
          />
        </SettingsHub>
      </div>
    </>
  );
}
