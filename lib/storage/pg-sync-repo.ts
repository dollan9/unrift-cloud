import { createHash, randomBytes } from "node:crypto";
import { pgQuery, pgTransaction } from "./pg";
import type { DesktopDeviceRecord, DesktopSyncConfig, SyncConflict } from "@/lib/workspace/types";

export const DEFAULT_WORKSPACE_ID = "ws_default";

export interface PgEntityRow {
  entity_type: string;
  entity_id: string;
  project_id: string | null;
  version: number;
  deleted: boolean;
  origin_device_id: string | null;
  content_hash: string | null;
  payload: Record<string, unknown>;
  updated_at: string;
}

export interface IncomingSyncChange {
  entityType: string;
  entityId: string;
  projectId?: string | null;
  op?: "upsert" | "delete";
  baseVersion?: number;
  clientMutationId?: string;
  contentHash?: string;
  payload: Record<string, unknown>;
}

function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value ?? {})).digest("hex");
}

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

/**
 * True transactional PostgreSQL entity sync engine:
 * - Row-per-entity storage in `workspace_entities`
 * - Append-only delta log in `sync_changes` with monotonic `BIGSERIAL seq`
 * - Idempotency via `(workspace_id, device_id, client_mutation_id)`
 * - Optimistic concurrency conflict detection (`baseVersion < current.version`)
 * - Tombstone propagation (`op = 'delete'`)
 */
export async function pgPushSyncChanges(input: {
  workspaceId?: string;
  deviceId: string;
  changes: IncomingSyncChange[];
}): Promise<{
  accepted: number;
  skippedDuplicate: number;
  conflicts: SyncConflict[];
  currentSeq: number;
}> {
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const deviceId = input.deviceId.trim().slice(0, 128) || "unknown-device";

  return pgTransaction(async (client) => {
    let accepted = 0;
    let skippedDuplicate = 0;
    const conflicts: SyncConflict[] = [];

    for (const raw of input.changes) {
      const entityType = String(raw.entityType ?? "").trim().slice(0, 64);
      const entityId = String(raw.entityId ?? "").trim().slice(0, 200);
      if (!entityType || !entityId) continue;

      const op = raw.op === "delete" ? "delete" : "upsert";
      const projectId =
        typeof raw.projectId === "string"
          ? raw.projectId
          : typeof raw.payload?.project_id === "string"
            ? raw.payload.project_id
            : typeof raw.payload?.projectId === "string"
              ? raw.payload.projectId
              : null;
      const payload = raw.payload && typeof raw.payload === "object" ? raw.payload : {};
      const contentHash = raw.contentHash || sha256Json(payload);
      const baseVersion = typeof raw.baseVersion === "number" && Number.isFinite(raw.baseVersion) ? raw.baseVersion : 0;
      const clientMutationId =
        typeof raw.clientMutationId === "string" && raw.clientMutationId.trim()
          ? raw.clientMutationId.trim().slice(0, 160)
          : null;

      // Idempotency guard
      if (clientMutationId) {
        const dup = await client.query<{ seq: string }>(
          `SELECT seq FROM sync_changes
           WHERE workspace_id = $1 AND device_id = $2 AND client_mutation_id = $3
           LIMIT 1`,
          [wsId, deviceId, clientMutationId],
        );
        if (dup.rowCount && dup.rowCount > 0) {
          skippedDuplicate += 1;
          continue;
        }
      }

      // Lock existing entity row if present
      const existingRes = await client.query<{
        version: number;
        content_hash: string | null;
        payload: Record<string, unknown>;
        deleted: boolean;
      }>(
        `SELECT version, content_hash, payload, deleted
         FROM workspace_entities
         WHERE workspace_id = $1 AND entity_type = $2 AND entity_id = $3
         FOR UPDATE`,
        [wsId, entityType, entityId],
      );

      const existing = existingRes.rows[0];
      if (existing) {
        // Exact same content hash -> idempotent no-op
        if (existing.content_hash === contentHash && existing.deleted === (op === "delete")) {
          skippedDuplicate += 1;
          continue;
        }
        // Real conflict when client edited an older version
        if (baseVersion > 0 && baseVersion < existing.version) {
          const conflictId = makeId("cnf");
          const at = new Date().toISOString();
          await client.query(
            `INSERT INTO sync_conflicts
             (id, workspace_id, entity_type, entity_id, device_id, base_version, server_version, client_payload, server_payload, resolved, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,FALSE,$10)`,
            [
              conflictId,
              wsId,
              entityType,
              entityId,
              deviceId,
              baseVersion,
              existing.version,
              JSON.stringify(payload),
              JSON.stringify(existing.payload),
              at,
            ],
          );
          conflicts.push({
            id: conflictId,
            entityType,
            entityId,
            localVersion: baseVersion,
            remoteVersion: existing.version,
            deviceId,
            reason: `Client baseVersion ${baseVersion} < server version ${existing.version}`,
            resolved: false,
            resolution: null,
            createdAt: at,
          });
          continue;
        }
      }

      const nextVersion = existing ? existing.version + 1 : 1;
      await client.query(
        `INSERT INTO workspace_entities
         (workspace_id, entity_type, entity_id, project_id, version, deleted, deleted_at, origin_device_id, content_hash, payload, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,NOW(),NOW())
         ON CONFLICT (workspace_id, entity_type, entity_id)
         DO UPDATE SET
           project_id = COALESCE(EXCLUDED.project_id, workspace_entities.project_id),
           version = EXCLUDED.version,
           deleted = EXCLUDED.deleted,
           deleted_at = EXCLUDED.deleted_at,
           origin_device_id = EXCLUDED.origin_device_id,
           content_hash = EXCLUDED.content_hash,
           payload = EXCLUDED.payload,
           updated_at = NOW()`,
        [
          wsId,
          entityType,
          entityId,
          projectId,
          nextVersion,
          op === "delete",
          op === "delete" ? new Date().toISOString() : null,
          deviceId,
          contentHash,
          JSON.stringify(payload),
        ],
      );

      await client.query(
        `INSERT INTO sync_changes
         (workspace_id, entity_type, entity_id, project_id, op, version, device_id, client_mutation_id, content_hash, payload, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,NOW())`,
        [
          wsId,
          entityType,
          entityId,
          projectId,
          op,
          nextVersion,
          deviceId,
          clientMutationId,
          contentHash,
          JSON.stringify(payload),
        ],
      );
      accepted += 1;
    }

    const seqRes = await client.query<{ current_seq: string }>(
      `SELECT COALESCE(MAX(seq), 0) AS current_seq FROM sync_changes WHERE workspace_id = $1`,
      [wsId],
    );
    const currentSeq = Number(seqRes.rows[0]?.current_seq ?? 0);
    await client.query(
      `UPDATE workspaces SET sync_seq = $2, updated_at = NOW() WHERE id = $1`,
      [wsId, currentSeq],
    );

    return { accepted, skippedDuplicate, conflicts, currentSeq };
  });
}

export async function pgPullSyncChanges(input: {
  workspaceId?: string;
  sinceSeq: number;
  limit?: number;
  headOnly?: boolean;
}) {
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const since = Math.max(0, Math.floor(input.sinceSeq));
  const limit = Math.min(500, Math.max(1, input.limit ?? 200));

  const seqRes = await pgQuery<{ current_seq: string; updated_at: string }>(
    `SELECT COALESCE(MAX(seq), 0) AS current_seq, COALESCE(MAX(created_at), NOW())::text AS updated_at
     FROM sync_changes WHERE workspace_id = $1`,
    [wsId],
  );
  const currentSeq = Number(seqRes.rows[0]?.current_seq ?? 0);
  const updatedAt = seqRes.rows[0]?.updated_at ?? new Date().toISOString();

  if (input.headOnly || currentSeq <= since) {
    return {
      schemaVersion: 2,
      currentSeq,
      changes: [],
      conflicts: [],
      updatedAt,
    };
  }

  const [changesRes, conflictsRes] = await Promise.all([
    pgQuery<{
      seq: string;
      entity_type: string;
      entity_id: string;
      project_id: string | null;
      op: "upsert" | "delete";
      version: number;
      device_id: string;
      payload: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT seq, entity_type, entity_id, project_id, op, version, device_id, payload, created_at
       FROM sync_changes
       WHERE workspace_id = $1 AND seq > $2
       ORDER BY seq ASC
       LIMIT $3`,
      [wsId, since, limit],
    ),
    pgQuery<{
      id: string;
      entity_type: string;
      entity_id: string;
      device_id: string;
      base_version: number;
      server_version: number;
      client_payload: unknown;
      server_payload: unknown;
      resolved: boolean;
      resolution: SyncConflict["resolution"];
      created_at: Date;
    }>(
      `SELECT id, entity_type, entity_id, device_id, base_version, server_version,
              client_payload, server_payload, resolved, resolution, created_at
       FROM sync_conflicts
       WHERE workspace_id = $1 AND resolved = FALSE
       ORDER BY created_at DESC
       LIMIT 100`,
      [wsId],
    ),
  ]);

  return {
    schemaVersion: 2,
    currentSeq,
    changes: changesRes.rows.map((r) => ({
      seq: Number(r.seq),
      entityType: r.entity_type,
      entityId: r.entity_id,
      projectId: r.project_id,
      op: r.op,
      version: r.version,
      deviceId: r.device_id,
      payload: r.payload,
      at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    })),
    conflicts: conflictsRes.rows.map((c) => ({
      id: c.id,
      entityType: c.entity_type,
      entityId: c.entity_id,
      localVersion: c.base_version,
      remoteVersion: c.server_version,
      deviceId: c.device_id,
      reason: `Client baseVersion ${c.base_version} < server version ${c.server_version}`,
      resolved: c.resolved,
      resolution: c.resolution,
      createdAt: c.created_at instanceof Date ? c.created_at.toISOString() : String(c.created_at),
    })),
    updatedAt,
  };
}

export async function pgGetEntityCounts(workspaceId = DEFAULT_WORKSPACE_ID) {
  const res = await pgQuery<{ entity_type: string; cnt: string }>(
    `SELECT entity_type, COUNT(*)::text AS cnt
     FROM workspace_entities
     WHERE workspace_id = $1 AND deleted = FALSE
     GROUP BY entity_type`,
    [workspaceId],
  );
  const map: Record<string, number> = {};
  for (const r of res.rows) map[r.entity_type] = Number(r.cnt);
  return {
    projects: map.project ?? 0,
    tasks: map.task ?? 0,
    memories: map.memory ?? 0,
    documents: map.document ?? 0,
    rules: map.rule ?? 0,
    skills: map.skill ?? 0,
    lessons: map.lesson ?? 0,
    failures: map.failure ?? 0,
    decisions: map.decision ?? 0,
    handoffs: map.handoff ?? 0,
    channels: map.channel ?? 0,
    messages: map.message ?? 0,
    artifacts: map.artifact ?? 0,
    intelligence: (map.memory ?? 0) + (map.knowledge ?? 0) + (map.rule ?? 0) + (map.skill ?? 0) + (map.lesson ?? 0) + (map.decision ?? 0),
  };
}

export async function pgListEntities(input: {
  workspaceId?: string;
  entityType: string;
  projectId?: string;
  limit?: number;
}): Promise<PgEntityRow[]> {
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const limit = Math.min(500, Math.max(1, input.limit ?? 100));
  const res = input.projectId
    ? await pgQuery<PgEntityRow>(
        `SELECT entity_type, entity_id, project_id, version, deleted, origin_device_id, content_hash, payload, updated_at::text
         FROM workspace_entities
         WHERE workspace_id = $1 AND entity_type = $2 AND project_id = $3 AND deleted = FALSE
         ORDER BY updated_at DESC LIMIT $4`,
        [wsId, input.entityType, input.projectId, limit],
      )
    : await pgQuery<PgEntityRow>(
        `SELECT entity_type, entity_id, project_id, version, deleted, origin_device_id, content_hash, payload, updated_at::text
         FROM workspace_entities
         WHERE workspace_id = $1 AND entity_type = $2 AND deleted = FALSE
         ORDER BY updated_at DESC LIMIT $3`,
        [wsId, input.entityType, limit],
      );
  return res.rows;
}

export async function pgUpsertDevice(input: DesktopDeviceRecord, workspaceId = DEFAULT_WORKSPACE_ID): Promise<DesktopDeviceRecord> {
  const res = await pgQuery<{
    id: string;
    installation_id: string;
    connection_id: string;
    account_name: string;
    account_email: string;
    workspace_id: string;
    workspace_name: string;
    name: string;
    platform: string;
    app_version: string;
    status: "online" | "offline" | "revoked";
    sync_config: DesktopSyncConfig;
    last_sync_seq: string;
    last_sync_at: Date | null;
    last_seen_at: Date;
    revoked_at: Date | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `INSERT INTO desktop_devices
     (id, workspace_id, installation_id, connection_id, account_name, account_email, workspace_name,
      name, platform, app_version, status, sync_config, last_sync_seq, last_sync_at, last_seen_at, revoked_at, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,NOW(),NOW())
     ON CONFLICT (installation_id)
     DO UPDATE SET
       connection_id = EXCLUDED.connection_id,
       account_name = EXCLUDED.account_name,
       account_email = EXCLUDED.account_email,
       name = EXCLUDED.name,
       platform = EXCLUDED.platform,
       app_version = EXCLUDED.app_version,
       status = EXCLUDED.status,
       sync_config = EXCLUDED.sync_config,
       last_seen_at = NOW(),
       revoked_at = EXCLUDED.revoked_at,
       updated_at = NOW()
     RETURNING *`,
    [
      input.id,
      workspaceId,
      input.installationId,
      input.connectionId,
      input.accountName,
      input.accountEmail,
      input.workspaceName,
      input.name,
      input.platform,
      input.appVersion,
      input.status,
      JSON.stringify(input.syncConfig),
      input.lastSyncSeq,
      input.lastSyncAt,
      input.lastSeenAt,
      input.revokedAt,
    ],
  );
  const r = res.rows[0]!;
  return {
    id: r.id,
    installationId: r.installation_id,
    connectionId: r.connection_id,
    accountName: r.account_name,
    accountEmail: r.account_email,
    workspaceId: r.workspace_id,
    workspaceName: r.workspace_name,
    name: r.name,
    platform: r.platform,
    appVersion: r.app_version,
    status: r.status,
    syncConfig: r.sync_config,
    lastSyncSeq: Number(r.last_sync_seq),
    lastSyncAt: r.last_sync_at ? r.last_sync_at.toISOString() : null,
    lastSeenAt: r.last_seen_at.toISOString(),
    revokedAt: r.revoked_at ? r.revoked_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}
