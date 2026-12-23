import { getAdapter } from "@/lib/adapter";
import { swrFetch } from "@/lib/adapter/cache";
import { getAuthConfig } from "@/lib/auth/config";
import { getWorkspaceStore } from "./index";
import type { ComponentHealth } from "./types";

/**
 * Produces an honest, component-by-component health report.
 * A successful adapter /health handshake NEVER marks storage scans, overview,
 * workspace storage, or AI integrations as healthy on its own.
 */
export async function getSystemHealth(): Promise<{
  overall: "healthy" | "degraded" | "unavailable";
  components: ComponentHealth[];
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  const components: ComponentHealth[] = [];

  // 1. Cloud service itself
  components.push({
    id: "cloud",
    label: "Cloud web service",
    status: "healthy",
    latencyMs: 0,
    message: "Next.js control plane responding",
    checkedAt,
  });

  // 2. Authentication configuration
  const auth = getAuthConfig();
  components.push({
    id: "auth",
    label: "Authentication (TOTP)",
    status: auth ? "healthy" : "unconfigured",
    latencyMs: null,
    message: auth
      ? `6-digit TOTP active (${auth.accountEmail})`
      : "AUTH_TOTP_SECRET or SESSION_SECRET missing",
    checkedAt,
  });

  // 3. Workspace Store
  const ws = getWorkspaceStore();
  try {
    const wsHealth = await ws.health();
    components.push({
      id: "workspaceStore",
      label: "Workspace store",
      status:
        wsHealth.mode === "ephemeral"
          ? "degraded"
          : wsHealth.status === "healthy"
            ? "healthy"
            : "degraded",
      latencyMs: null,
      message: `${wsHealth.label} · ${wsHealth.counts.projects} projects, ${wsHealth.counts.tasks} tasks`,
      checkedAt,
    });
    components.push({
      id: "sync",
      label: "Synchronization",
      status: wsHealth.counts.conflicts > 0 ? "degraded" : "healthy",
      latencyMs: null,
      message:
        wsHealth.counts.conflicts > 0
          ? `${wsHealth.counts.conflicts} unresolved conflict(s) · seq ${wsHealth.syncSeq}`
          : `Change cursor seq ${wsHealth.syncSeq}`,
      checkedAt,
    });
    components.push({
      id: "aiGateway",
      label: "AI Gateway (MCP / Code Mode)",
      status: "healthy",
      latencyMs: null,
      message: `${wsHealth.counts.assistants} assistant(s) registered · 22 gateway operations`,
      checkedAt,
    });
  } catch (err) {
    components.push({
      id: "workspaceStore",
      label: "Workspace store",
      status: "unavailable",
      latencyMs: null,
      message: err instanceof Error ? err.message : "Workspace store unavailable",
      checkedAt,
    });
  }

  // 4. Upstream adapter handshake (cached SWR so repeat probes are instant)
  const adapter = getAdapter();
  const cachedHealth = await swrFetch(
    "adapter:health",
    () => adapter.health(),
    { ttlMs: 30_000, maxStaleMs: 10 * 60_000, coldTimeoutMs: 2500 },
  );
  const adapterHealth = cachedHealth.value ?? {
    status: "degraded" as const,
    mode: "live" as const,
    protocolVersion: "1.0",
    endpointLabel: null,
    latencyMs: null,
    lastHandshakeAt: null,
    sse: "disconnected" as const,
    message: cachedHealth.error ?? "Adapter health warming in background",
    capabilities: {
      overview: false, storage: false, explorer: false, downloads: false,
      backups: false, restore: false, integrity: false, pairing: false,
      devices: false, policy: false, events: false,
    },
  };
  components.push({
    id: "adapter",
    label: "Storage adapter handshake",
    status:
      adapterHealth.mode === "unconfigured"
        ? "unconfigured"
        : adapterHealth.status === "connected"
          ? "healthy"
          : adapterHealth.status === "degraded"
            ? "degraded"
            : "unavailable",
    latencyMs: adapterHealth.latencyMs,
    message: adapterHealth.message ?? `Mode: ${adapterHealth.mode}`,
    checkedAt,
  });

  if (adapterHealth.components?.storage) {
    const s = adapterHealth.components.storage;
    components.push({
      id: "storage",
      label: "Upstream storage",
      status: s.status === "healthy" ? "healthy" : s.status === "unavailable" ? "unavailable" : "degraded",
      latencyMs: s.latencyMs ?? null,
      message: s.message ?? (s.status === "healthy" ? "Reachable" : "Unavailable"),
      checkedAt,
    });
  } else {
    components.push({
      id: "storage",
      label: "Upstream storage",
      status:
        adapterHealth.mode === "unconfigured"
          ? "unconfigured"
          : adapterHealth.status === "connected"
            ? "unknown"
            : "unavailable",
      latencyMs: null,
      message:
        adapterHealth.mode === "unconfigured"
          ? "No storage backend configured"
          : "Adapter does not report granular storage health yet",
      checkedAt,
    });
  }

  if (adapterHealth.components?.scan) {
    const sc = adapterHealth.components.scan;
    components.push({
      id: "scan",
      label: "Storage tree scan cache",
      status: sc.status === "healthy" ? "healthy" : sc.status === "warming" || sc.status === "degraded" ? "degraded" : "unknown",
      latencyMs: null,
      message: sc.message ?? `${sc.fileCount ?? "?"} files · ${sc.stale ? "stale" : "fresh"}`,
      checkedAt,
    });
  }

  const hasUnavailable = components.some((c) => c.status === "unavailable");
  const hasDegraded = components.some((c) => c.status === "degraded");
  const overall = hasUnavailable ? "degraded" : hasDegraded ? "degraded" : "healthy";

  return { overall, components, checkedAt };
}
