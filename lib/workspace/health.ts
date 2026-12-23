import { getAdapter } from "@/lib/adapter";
import { swrFetch } from "@/lib/adapter/cache";
import { getAuthConfig } from "@/lib/auth/config";
import {artifactStorageStatus} from "@/lib/storage/hidrive-artifacts";
import {hasExplicitTestBlobStore} from "@/lib/storage/blob";
import { isPostgresConfigured, pgHealthCheck } from "@/lib/storage/pg";
import { GATEWAY_CAPABILITIES } from "./gateway";
import { getWorkspaceStore } from "./index";
import type { ComponentHealth } from "./types";

/**
 * Produces an honest, component-by-component health report.
 * - Executes a live PostgreSQL health probe with measured latency when DATABASE_URL is configured.
 * - Reports exact GATEWAY_CAPABILITIES count and object storage availability.
 * - Marks overall as "unavailable" when core durable workspace storage is unavailable.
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

  // 3. Durable PostgreSQL probe (when configured)
  let pgLatency: number | null = null;
  if (isPostgresConfigured()) {
    const pg = await pgHealthCheck();
    pgLatency = pg.latencyMs;
    components.push({
      id: "database",
      label: "PostgreSQL database",
      status: pg.ok ? "healthy" : "unavailable",
      latencyMs: pg.latencyMs,
      message: pg.ok
        ? `Connected (${pg.appliedMigrations.length} migration(s))`
        : (pg.error ?? "PostgreSQL unreachable"),
      checkedAt,
    });
  }

  // 4. Workspace Store
  let coreUnavailable = false;
  try {
    const ws = getWorkspaceStore();
    const t0 = Date.now();
    const wsHealth = await ws.health();
    const wsLatency = pgLatency ?? Date.now() - t0;
    components.push({
      id: "workspaceStore",
      label: "Workspace store",
      status:
        wsHealth.mode === "ephemeral"
          ? "degraded"
          : wsHealth.status === "healthy"
            ? "healthy"
            : "degraded",
      latencyMs: wsLatency,
      message: `${wsHealth.label} · ${wsHealth.counts.projects} projects, ${wsHealth.counts.tasks} tasks, ${wsHealth.counts.intelligence} intelligence`,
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
          : `Change cursor seq ${wsHealth.syncSeq} (${wsHealth.mode})`,
      checkedAt,
    });
    components.push({
      id: "aiGateway",
      label: "AI Gateway (MCP / Code Mode)",
      status: "healthy",
      latencyMs: null,
      message: `${wsHealth.counts.assistants} assistant(s) registered · ${GATEWAY_CAPABILITIES.length} gateway operations`,
      checkedAt,
    });
  } catch (err) {
    coreUnavailable = true;
    components.push({
      id: "workspaceStore",
      label: "Workspace store",
      status: "unavailable",
      latencyMs: null,
      message: err instanceof Error ? err.message : "Workspace store unavailable",
      checkedAt,
    });
  }

  // Configuration is not proof of provider health: only actual uploads produce verified receipts.
  try{
    const art=isPostgresConfigured()?await artifactStorageStatus():{configured:false,lastVerified:null};
    components.push({id:"blobStorage",label:"Private artifact storage",status:art.configured?"unknown":hasExplicitTestBlobStore()?"unknown":"unconfigured",latencyMs:null,checkedAt,
     message:art.configured?"HiDrive configured. "+(art.lastVerified?"Last verified upload: "+new Date(art.lastVerified).toISOString():"No verified upload yet.")+" Provider not probed in this check.":hasExplicitTestBlobStore()?"Explicit local test store; not HiDrive.":"Private HiDrive grant disconnected; new uploads disabled."});
  }catch{components.push({id:"blobStorage",label:"Private artifact storage",status:"unavailable",latencyMs:null,message:"HiDrive grant status unavailable.",checkedAt});}

  // 6. Optional Upstream storage adapter handshake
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
  }

  const dbUnavailable = components.some((c) => c.id === "database" && c.status === "unavailable");
  const hasUnavailable = components.some((c) => c.status === "unavailable");
  const hasDegraded = components.some((c) => c.status === "degraded");
  const overall =
    coreUnavailable || dbUnavailable
      ? "unavailable"
      : hasUnavailable || hasDegraded
        ? "degraded"
        : "healthy";

  return { overall, components, checkedAt };
}
