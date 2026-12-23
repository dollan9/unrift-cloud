import {NATIVE_KINDS,nativeSchema,projectNative,parentNativeKind} from "./native-recovery";
import {markedPrivate} from "@/lib/knowledge-archive/contract";
import {pgPayload,pgIndexText,requirePgIdentifier} from "./pg-unicode";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pgQuery, pgWorkspaceTransaction as pgTransaction } from "./pg";
import {
  canonicalEntityType,
  extractSearchText,
  INTELLIGENCE_ENTITY_TYPES,
  normalizeIncomingEntity,
} from "./entity-codec";
import { assertScope, redactSecrets } from "@/lib/workspace/security";
import type {
  AuditEntry,
  DesktopDeviceRecord,
  DesktopSyncConfig,
  GlobalSearchResult,
  Principal,
  SyncConflict,
  WorkspaceEvent,
} from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const DEFAULT_WORKSPACE_ID = "ws_default";

export interface PgEntityRow<T = Record<string, unknown>> {
  entity_type: string;
  entity_id: string;
  project_id: string | null;
  version: number;
  deleted: boolean;
  origin_device_id: string | null;
  content_hash: string | null;
  payload: T;
  created_at?: string | Date;
  updated_at: string | Date;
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

type MutationReceipt = {clientMutationId:string;entityType:string;entityId:string;op:string;baseVersion:number;contentHash:string;status:"accepted"|"duplicate"|"conflict";serverVersion:number;conflictId?:string;conflictResolved?:boolean};
function requestDigest(value:unknown){
  return createHash("sha256").update(JSON.stringify(value,(_k,v)=>v && typeof v==="object"&&!Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest("hex");
}
function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function toIso(d: Date | string | null | undefined): string {
  if (!d) return new Date().toISOString();
  return d instanceof Date ? d.toISOString() : String(d);
}

/**
 * Transactional helper: upserts an entity row in `workspace_entities` and appends a monotonic
 * delta entry to `sync_changes`, updating `workspaces.sync_seq` and optionally logging to
 * `workspace_events` and `audit_log` all within one ACID transaction.
 */
export async function pgCommitEntityTx(
  client: PoolClient,
  input: {
    workspaceId?: string;
    entityType: string;
    entityId: string;
    projectId: string | null;
    op: "upsert" | "delete";
    version: number;
    payload: Record<string, unknown>;
    deviceId?: string;
    eventType?: string;
    principal?: Principal;
    auditAction?: string;
    auditDetail?: string;
    clientMutationId?: string | null;
  },
): Promise<{ seq: number; at: string }> {
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const canonicalType = canonicalEntityType(input.entityType, input.payload);
  const contentHash = sha256Json(input.payload);
  const searchText = input.op === "delete" ? "" : extractSearchText(canonicalType, input.payload);
  const deviceId = input.deviceId ?? "cloud";
  const at = new Date().toISOString();
  for(const [key,val] of Object.entries({workspaceId:wsId,entityType:canonicalType,entityId:input.entityId,projectId:input.projectId,deviceId,clientMutationId:input.clientMutationId}))requirePgIdentifier(val,key);
  const stored=pgPayload(input.payload);

  await client.query(
    `INSERT INTO workspace_entities (
       workspace_id, entity_type, entity_id, project_id, version, deleted, deleted_at,
       origin_device_id, content_hash, payload, search_text, created_at, updated_at, payload_exact
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,NOW(),NOW(),$12::json)
     ON CONFLICT (workspace_id, entity_type, entity_id)
     DO UPDATE SET
       project_id = COALESCE(EXCLUDED.project_id, workspace_entities.project_id),
       version = EXCLUDED.version,
       deleted = EXCLUDED.deleted,
       deleted_at = EXCLUDED.deleted_at,
       origin_device_id = EXCLUDED.origin_device_id,
       content_hash = EXCLUDED.content_hash,
       payload = EXCLUDED.payload, payload_exact = EXCLUDED.payload_exact,
       search_text = EXCLUDED.search_text,
       updated_at = NOW()`,
    [
      wsId,
      canonicalType,
      input.entityId,
      input.projectId,
      input.version,
      input.op === "delete",
      input.op === "delete" ? at : null,
      deviceId,
      contentHash,
      stored.indexed,
      pgIndexText(searchText),stored.exact,
    ],
  );

  const changeRes = await client.query<{ seq: string }>(
    `INSERT INTO sync_changes (
       workspace_id, entity_type, entity_id, project_id, op, version, device_id,
       client_mutation_id, content_hash, payload, created_at, payload_exact
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,NOW(),$11::json)
     RETURNING seq`,
    [
      wsId,
      canonicalType,
      input.entityId,
      input.projectId,
      input.op,
      input.version,
      deviceId,
      input.clientMutationId ?? null,
      contentHash,
      stored.indexed,stored.exact,
    ],
  );
  const seq = Number(changeRes.rows[0]?.seq ?? 0);

  await client.query(
    `UPDATE workspaces SET sync_seq = GREATEST(sync_seq, $2), updated_at = NOW() WHERE id = $1`,
    [wsId, seq],
  );

  if (input.eventType) {
    await client.query(
      `INSERT INTO workspace_events (id, workspace_id, event_type, project_id, actor_id, payload, at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        `evt_${seq}_${randomBytes(2).toString("hex")}`,
        wsId,
        input.eventType,
        input.projectId,
        input.principal?.id ?? deviceId,
        JSON.stringify({
          entityType: canonicalType,
          entityId: input.entityId,
          version: input.version,
          op: input.op,
        }),
      ],
    );
  }

  if (input.auditAction && input.principal) {
    await pgRecordAuditTx(client, {
      workspaceId: wsId,
      principal: input.principal,
      action: input.auditAction,
      resourceType: canonicalType,
      resourceId: input.entityId,
      projectId: input.projectId,
      outcome: "ok",
      detail: input.auditDetail ?? `${input.auditAction} ${input.entityId}`,
    });
  }

  return { seq, at };
}

export async function pgRecordAuditTx(
  client: PoolClient,
  input: {
    workspaceId?: string;
    principal: Principal;
    action: string;
    resourceType: string;
    resourceId: string;
    projectId: string | null;
    outcome: AuditEntry["outcome"];
    detail: string;
    correlationId?: string;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (
       id, workspace_id, correlation_id, actor_id, actor_name, action,
       resource_type, resource_id, project_id, outcome, detail, at
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())`,
    [
      makeId("aud"),
      input.workspaceId ?? DEFAULT_WORKSPACE_ID,
      input.correlationId ?? randomUUID(),
      input.principal.id,
      pgIndexText(input.principal.name),
      input.action,
      input.resourceType,
      input.resourceId,
      input.projectId,
      input.outcome,
      pgIndexText(redactSecrets(input.detail).slice(0, 600)),
    ],
  );
}

export async function pgRecordAuditStandalone(input: {
  workspaceId?: string;
  principal: Principal;
  action: string;
  resourceType: string;
  resourceId: string;
  projectId: string | null;
  outcome: AuditEntry["outcome"];
  detail: string;
}): Promise<void> {
  await pgQuery(
    `INSERT INTO audit_log (
       id, workspace_id, correlation_id, actor_id, actor_name, action,
       resource_type, resource_id, project_id, outcome, detail, at
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())`,
    [
      makeId("aud"),
      input.workspaceId ?? DEFAULT_WORKSPACE_ID,
      randomUUID(),
      input.principal.id,
      pgIndexText(input.principal.name),
      input.action,
      input.resourceType,
      input.resourceId,
      input.projectId,
      input.outcome,
      pgIndexText(redactSecrets(input.detail).slice(0, 600)),
    ],
  );
}

export async function pgNextTaskNumberTx(
  client: PoolClient,
  projectId: string,
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<number> {
  const res = await client.query<{ task_counters: Record<string, number> | null }>(
    `SELECT task_counters FROM workspaces WHERE id = $1 FOR UPDATE`,
    [workspaceId],
  );
  const counters = { ...(res.rows[0]?.task_counters ?? {}) };
  const next = (Number(counters[projectId] ?? 0) || 0) + 1;
  counters[projectId] = next;
  await client.query(
    `UPDATE workspaces SET task_counters = $2::jsonb, updated_at = NOW() WHERE id = $1`,
    [workspaceId, JSON.stringify(counters)],
  );
  return next;
}

export async function pgGetEntityById<T = Record<string, unknown>>(
  entityType: string,
  entityId: string,
  opts: { workspaceId?: string; includeDeleted?: boolean; client?: PoolClient; forUpdate?: boolean } = {},
): Promise<PgEntityRow<T> | null> {
  const wsId = opts.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const canonicalType = canonicalEntityType(entityType);
  const sql = `SELECT entity_type, entity_id, project_id, version, deleted, origin_device_id, content_hash, COALESCE(payload_exact,payload::json) AS payload, created_at, updated_at
     FROM workspace_entities
     WHERE workspace_id = $1 AND entity_type = $2 AND entity_id = $3
     ${opts.includeDeleted ? "" : "AND deleted = FALSE"}
     ${opts.forUpdate ? "FOR UPDATE" : ""}`;
  const res = opts.client
    ? await opts.client.query<PgEntityRow<T>>(sql, [wsId, canonicalType, entityId])
    : await pgQuery<PgEntityRow<T>>(sql, [wsId, canonicalType, entityId]);
  return res.rows[0] ?? null;
}

export async function pgListEntitiesByTypes<T = Record<string, unknown>>(input: {
  workspaceId?: string;
  entityTypes: readonly string[];
  projectId?: string | null;
  includeDeleted?: boolean;
  limit?: number;
  client?: PoolClient;
}): Promise<PgEntityRow<T>[]> {
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const types = input.entityTypes.map((t) => canonicalEntityType(t));
  const limit = Math.min(2000, Math.max(1, input.limit ?? 1000));
  const params: unknown[] = [wsId, types];
  let where = `workspace_id = $1 AND entity_type = ANY($2::text[])`;
  if (!input.includeDeleted) where += ` AND deleted = FALSE`;
  if (input.projectId !== undefined) {
    if (input.projectId === null) {
      where += ` AND project_id IS NULL`;
    } else {
      params.push(input.projectId);
      where += ` AND project_id = $${params.length}`;
    }
  }
  params.push(limit);
  const sql = `SELECT entity_type, entity_id, project_id, version, deleted, origin_device_id, content_hash, COALESCE(payload_exact,payload::json) AS payload, created_at, updated_at
     FROM workspace_entities
     WHERE ${where}
     ORDER BY updated_at DESC
     LIMIT $${params.length}`;
  const res = input.client
    ? await input.client.query<PgEntityRow<T>>(sql, params)
    : await pgQuery<PgEntityRow<T>>(sql, params);
  return res.rows;
}

/**
 * Indexed PostgreSQL Full-Text Search (with prefix/ILIKE fallback for short keys like PROJ-1)
 * across `workspace_entities`. Scales cleanly to 10,000+ records in < 20ms.
 */
export async function pgSearchEntities(
  query: string,
  opts: {
    workspaceId?: string;
    projectId?: string;
    types?: string[];
    allowedProjectIds?: string[] | null;
    allowedNativeKinds?: string[];
    limit?: number;
  } = {},
): Promise<GlobalSearchResult[]> {
  const q = pgIndexText(query).trim();
  if (!q) return [];
  const wsId = opts.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const limit = Math.min(100, Math.max(1, opts.limit ?? 30));

  const runSearch = async (useIlikeFallback: boolean) => {
    const params: unknown[] = [wsId, q];
    const conditions: string[] = [
      `workspace_id = $1`,
      `deleted = FALSE`,
      useIlikeFallback
        ? `search_text ILIKE '%' || $2 || '%'`
        : `to_tsvector('simple', search_text) @@ plainto_tsquery('simple', $2)`,
    ];

    if (opts.projectId) {
      params.push(opts.projectId);
      conditions.push(`project_id = $${params.length}`);
    }
    if (opts.allowedProjectIds !== undefined && opts.allowedProjectIds !== null) {
      params.push(opts.allowedProjectIds);
      conditions.push(`(project_id IS NULL OR project_id = ANY($${params.length}::text[]))`);
    }
    if(opts.allowedNativeKinds){
      params.push(NATIVE_KINDS.filter(k=>!opts.allowedNativeKinds!.includes(k)));
      conditions.push(`NOT (entity_type = ANY($${params.length}::text[]))`);
    }
    if (opts.types && opts.types.length > 0) {
      const mapped = opts.types.map((t) => canonicalEntityType(t));
      params.push(mapped);
      conditions.push(`entity_type = ANY($${params.length}::text[])`);
    }
    params.push(limit);

    return pgQuery<{
      entity_type: string;
      entity_id: string;
      project_id: string | null;
      payload: Record<string, unknown>;
      updated_at: Date;
      rank: number;
    }>(
      `SELECT entity_type, entity_id, project_id, COALESCE(payload_exact,payload::json) AS payload, updated_at,
              (
                ts_rank(to_tsvector('simple', search_text), plainto_tsquery('simple', $2)) * 100
                + CASE WHEN lower(coalesce(payload->>'title', payload->>'name', '')) = lower($2) THEN 100
                       WHEN lower(coalesce(payload->>'title', payload->>'name', '')) LIKE lower($2) || '%' THEN 60
                       WHEN lower(coalesce(payload->>'title', payload->>'name', '')) LIKE '%' || lower($2) || '%' THEN 35
                       ELSE 10 END
              ) AS rank
       FROM workspace_entities
       WHERE ${conditions.join(" AND ")}
       ORDER BY rank DESC, updated_at DESC
       LIMIT $${params.length}`,
      params,
    );
  };

  let res = await runSearch(false);
  if (res.rows.length === 0) {
    res = await runSearch(true);
  }

  return res.rows
    .filter((r) => {
      if (r.payload?.verification === "superseded") return false;
      if (r.payload?.deletedAt) return false;
      return true;
    })
    .map((r) => {
      const p = r.payload ?? {};
      const type = r.entity_type === "document" ? "doc" : r.entity_type;
      let title = String(p.title ?? p.name ?? p.label ?? r.entity_id);
      let snippet = String(p.summary ?? p.objective ?? p.description ?? p.content ?? p.body ?? p.currentState ?? p.body_md ?? p.vision_summary ?? p.goal ?? p.purpose ?? "").slice(0, 140);
      let href = "/";
      if (type === "project") {
        href = `/projects/${r.entity_id}`;
      } else if (type === "task") {
        title = `${String(p.key ?? "TSK")} · ${String(p.title ?? r.entity_id)}`;
        href = `/tasks?task=${r.entity_id}`;
      } else if (type === "doc") {
        href = `/knowledge?doc=${r.entity_id}`;
      } else if (type === "database") {
        const recs = Array.isArray(p.records) ? p.records.length : 0;
        snippet = `${recs} records · ${String(p.description ?? "")}`.slice(0, 140);
        href = `/databases?id=${r.entity_id}`;
      } else if (type === "message") {
        title = `${String(p.authorName ?? "Message")}: ${String(p.body ?? "").slice(0, 50)}`;
        href = `/channels?channel=${String(p.channelId ?? "chn_general")}`;
      } else if (type === "handoff") {
        title = `Handoff v${String(p.version ?? 1)} · ${String(p.sourceAssistant ?? "assistant")}`;
        href = `/projects/${r.project_id ?? ""}?tab=handoffs`;
      } else if (type === "artifact") {
        snippet = `${String(p.location ?? "local")} · ${String(p.pathOrUrl ?? "")}`.slice(0, 140);
        href = `/files?project=${r.project_id ?? ""}`;
      } else if (type === "memory") {
        href = "/memory";
      } else if (type === "rule") {
        href = "/rules";
      } else if (type === "skill") {
        href = "/skills";
      } else if (type === "software" || type === "mistake" || type === "solution") {
        href = "/intelligence/software";
      } else {
        href = "/intelligence/domain";
      }
      return {
        id: r.entity_id,
        type: type as GlobalSearchResult["type"],
        title,
        snippet,
        projectId: r.project_id,
        href,
        score: Math.round(Number(r.rank ?? 10)),
        updatedAt: toIso(r.updated_at),
      };
    });
}

export async function pgListAudit(limit = 100, workspaceId = DEFAULT_WORKSPACE_ID): Promise<AuditEntry[]> {
  const safe = Math.min(500, Math.max(1, limit));
  const res = await pgQuery<{
    id: string;
    correlation_id: string;
    actor_id: string;
    actor_name: string;
    action: string;
    resource_type: string;
    resource_id: string;
    project_id: string | null;
    outcome: AuditEntry["outcome"];
    detail: string;
    at: Date;
  }>(
    `SELECT * FROM audit_log WHERE workspace_id = $1 ORDER BY at DESC LIMIT $2`,
    [workspaceId, safe],
  );
  return res.rows.map((r) => ({
    id: r.id,
    correlationId: r.correlation_id,
    actorId: r.actor_id,
    actorName: r.actor_name,
    action: r.action,
    resourceType: r.resource_type,
    resourceId: r.resource_id,
    projectId: r.project_id,
    outcome: r.outcome,
    detail: r.detail,
    at: toIso(r.at),
  }));
}

export async function pgListEvents(limit = 50, workspaceId = DEFAULT_WORKSPACE_ID): Promise<WorkspaceEvent[]> {
  const safe = Math.min(200, Math.max(1, limit));
  const res = await pgQuery<{
    id: string;
    event_type: string;
    project_id: string | null;
    actor_id: string;
    payload: Record<string, unknown>;
    at: Date;
  }>(
    `SELECT * FROM workspace_events WHERE workspace_id = $1 ORDER BY at DESC LIMIT $2`,
    [workspaceId, safe],
  );
  return res.rows.map((r) => ({
    id: r.id,
    type: r.event_type,
    projectId: r.project_id,
    actorId: r.actor_id,
    payload: r.payload ?? {},
    at: toIso(r.at),
  }));
}

export async function pgResolveConflict(
  id: string,
  resolution: "keep_server" | "accept_client" | "merged",
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<SyncConflict> {
  return pgTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      entity_type: string;
      entity_id: string;
      device_id: string;
      base_version: number;
      server_version: number;
      client_payload: Record<string, unknown>;
      server_payload: Record<string, unknown>;
      resolved: boolean;
      resolution: SyncConflict["resolution"];
      created_at: Date;
    }>(
      `SELECT *,COALESCE(client_payload_exact,client_payload::json) AS client_payload,COALESCE(server_payload_exact,server_payload::json) AS server_payload FROM sync_conflicts WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspaceId, id],
    );
    const row = res.rows[0];
    if (!row) throw new WorkspaceError("NOT_FOUND", `Conflict not found: ${id}`, 404);

    if ((row as {duplicate_of?:string}).duplicate_of) throw new WorkspaceError("CONFLICT","This entry is an exact replay. Review the original conflict instead.",409);
    if (row.resolved) throw new WorkspaceError("CONFLICT","This conflict is already resolved.",409);
    if (resolution === "merged") throw new WorkspaceError("VALIDATION","Save the explicit merged entity using its current version first.",400);
    if (resolution === "accept_client" && nativeSchema(row.entity_type)) throw new WorkspaceError("VALIDATION","Reviewed native records must be resubmitted with their current version through the validated sync route.",400);
    if (resolution === "accept_client" && row.client_payload) {
      const current = await pgGetEntityById(row.entity_type,row.entity_id,{workspaceId,client,forUpdate:true,includeDeleted:true});
      if (current?.version !== row.server_version) throw new WorkspaceError("VERSION_CONFLICT","The server record changed again; review its current version first.",409);
      if (row.client_payload.deletedAt) throw new WorkspaceError("VALIDATION","Submit a confirmed delete at the current version.",400);
      const normalized = normalizeIncomingEntity(
        row.entity_type,
        row.entity_id,
        row.client_payload,
        new Date().toISOString(),
      );
      await pgCommitEntityTx(client, {
        workspaceId,
        entityType: normalized.canonicalType,
        entityId: row.entity_id,
        projectId: normalized.projectId,
        op: "upsert",
        version: row.server_version + 1,
        payload: { ...normalized.payload, version: row.server_version + 1 },
        deviceId: row.device_id,
      });
    }

    await client.query(
      `UPDATE sync_conflicts SET resolved = TRUE, resolution = $3, resolved_at = NOW() WHERE id = $1 AND workspace_id = $2`,
      [id, workspaceId, resolution],
    );

    return {
      id: row.id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      localVersion: row.base_version,
      remoteVersion: row.server_version,
      deviceId: row.device_id,
      reason: `Client baseVersion ${row.base_version} < server version ${row.server_version}`,
      resolved: true,
      resolution,
      createdAt: toIso(row.created_at),
    };
  }, workspaceId);
}

export async function pgGetWorkspaceMeta(workspaceId = DEFAULT_WORKSPACE_ID) {
  const [wsRes, countsRes, conflictRes, pendingAprRes] = await Promise.all([
    pgQuery<{ sync_seq: string; updated_at: Date; task_counters: Record<string, number>; saved_searches: string[] }>(
      `SELECT sync_seq, updated_at, task_counters, saved_searches FROM workspaces WHERE id = $1 LIMIT 1`,
      [workspaceId],
    ),
    pgQuery<{ entity_type: string; cnt: string }>(
      `SELECT entity_type, COUNT(*)::text AS cnt FROM workspace_entities WHERE workspace_id = $1 AND deleted = FALSE GROUP BY entity_type`,
      [workspaceId],
    ),
    pgQuery<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM sync_conflicts WHERE workspace_id = $1 AND resolved = FALSE AND duplicate_of IS NULL`,
      [workspaceId],
    ),
    pgQuery<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM workspace_entities WHERE workspace_id = $1 AND entity_type = 'approval' AND deleted = FALSE AND payload->>'status' = 'pending'`,
      [workspaceId],
    ),
  ]);
  const map: Record<string, number> = {};
  for (const r of countsRes.rows) map[r.entity_type] = Number(r.cnt);
  let intelligence = 0;
  for (const k of INTELLIGENCE_ENTITY_TYPES) intelligence += map[k] ?? 0;

  return {
    syncSeq: Number(wsRes.rows[0]?.sync_seq ?? 0),
    updatedAt: toIso(wsRes.rows[0]?.updated_at),
    taskCounters: wsRes.rows[0]?.task_counters ?? {},
    savedSearches: Array.isArray(wsRes.rows[0]?.saved_searches) ? wsRes.rows[0]!.saved_searches : [],
    counts: {
      projects: map.project ?? 0,
      tasks: map.task ?? 0,
      docs: map.document ?? 0,
      intelligence,
      databases: map.database ?? 0,
      channels: map.channel ?? 0,
      messages: map.message ?? 0,
      checkpoints: map.checkpoint ?? 0,
      handoffs: map.handoff ?? 0,
      assistants: map.assistant ?? 0,
      pendingApprovals: Number(pendingAprRes.rows[0]?.cnt ?? 0),
      conflicts: Number(conflictRes.rows[0]?.cnt ?? 0),
    },
  };
}

export async function pgInsertStoredObject(input: {
  id: string;
  workspaceId?: string;
  projectId: string | null;
  storageProvider: string;
  objectKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}) {
  await pgQuery(
    `INSERT INTO stored_objects
       (id, workspace_id, project_id, storage_provider, object_key, filename, mime_type, size_bytes, sha256, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
     ON CONFLICT (id) DO NOTHING`,
    [
      input.id,
      input.workspaceId ?? DEFAULT_WORKSPACE_ID,
      input.projectId,
      input.storageProvider,
      input.objectKey,
      input.filename,
      input.mimeType,
      input.sizeBytes,
      input.sha256,
    ],
  );
}

export async function pgGetStoredObject(id: string, workspaceId = DEFAULT_WORKSPACE_ID) {
  const res = await pgQuery<{
    id: string;
    workspace_id: string;
    project_id: string | null;
    storage_provider: string;
    object_key: string;
    filename: string;
    mime_type: string;
    size_bytes: string;
    sha256: string;
    created_at: Date;
  }>(
    `SELECT * FROM stored_objects WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
    [workspaceId, id],
  );
  return res.rows[0] ?? null;
}

/**
 * True transactional PostgreSQL entity sync engine (unified with WorkspaceStore):
 * - Normalizes Desktop snake_case and Cloud camelCase payloads losslessly via `entity-codec`
 * - Row-per-entity storage in `workspace_entities` with `search_text` GIN FTS indexing
 * - Append-only delta log in `sync_changes` with monotonic `BIGSERIAL seq`
 * - Idempotency via `(workspace_id, device_id, client_mutation_id)` and exact content hash match
 * - Optimistic concurrency conflict detection (`baseVersion < current.version`)
 * - Tombstone propagation (`op = 'delete'`)
 */
export async function pgPushSyncChanges(input: {
  workspaceId?: string;
  deviceId: string;
  changes: IncomingSyncChange[];
  principal?: Principal;
}): Promise<{
  accepted: number;
  skippedDuplicate: number;
  receiptVersion: 1;
  mutationReceipts: MutationReceipt[];
  conflicts: SyncConflict[];
  currentSeq: number;
}> {
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const deviceId = input.deviceId.trim().slice(0, 128) || "unknown-device";

  return pgTransaction(async (client) => {
    let accepted = 0;
    let skippedDuplicate = 0;
    const conflicts: SyncConflict[] = [];
    const now = new Date().toISOString();

    const mutationReceipts:MutationReceipt[]=[];
    const pending:{mutation:string;digest:string;version:number;conflict:string|null}[]=[];
    const ids=input.changes.map(c=>c.clientMutationId).filter((m):m is string=>typeof m==="string"&&!!m.trim());
    if(ids.some(m=>m!==m.trim()||m.length>160)||new Set(ids).size!==ids.length)
      throw new WorkspaceError("INVALID_MUTATION_ID","Mutation IDs must be unique within a request and at most 160 characters.",400);
    for(const id of ids) requirePgIdentifier(id,"clientMutationId");
    const prior=new Map((ids.length?(await client.query(
      `SELECT r.mutation_id,r.request_digest,r.server_version,r.conflict_id,c.resolved,c.resolution,c.created_at
       FROM sync_mutation_receipts r LEFT JOIN sync_conflicts c ON c.id=r.conflict_id
       WHERE r.workspace_id=$1 AND r.device_id=$2 AND r.mutation_id=ANY($3::text[])`,[wsId,deviceId,ids])).rows:[])
      .map(row=>[String(row.mutation_id),row]));
    for (const raw of input.changes) {
      const rawType = String(raw.entityType ?? "").trim().slice(0, 64);
      const entityId = String(raw.entityId ?? "").trim().slice(0, 200);
      if (!rawType || !entityId) continue;

      const op = raw.op === "delete" ? "delete" : "upsert";
      const rawPayload = raw.payload && typeof raw.payload === "object" ? raw.payload : {};
      const normalized = op === "delete"
        ? {
            canonicalType: canonicalEntityType(rawType, rawPayload),
            projectId:
              typeof raw.projectId === "string"
                ? raw.projectId
                : typeof rawPayload.projectId === "string"
                  ? rawPayload.projectId
                  : typeof rawPayload.project_id === "string"
                    ? rawPayload.project_id
                    : null,
            payload: { id: entityId, deletedAt: now },
            searchText: "",
          }
        : normalizeIncomingEntity(rawType, entityId, { ...rawPayload, projectId: raw.projectId ?? rawPayload.projectId ?? rawPayload.project_id }, now);

      const entityType = normalized.canonicalType;
      const projectId = normalized.projectId;
      let payload = normalized.payload;
      const native=nativeSchema(entityType);
      if(native&&op==="upsert"){
        for(const parent of native.parents){
          const id=payload[parent.column];
          if(id===null||id===undefined||id==="")continue;
          const kind=parentNativeKind(parent.table);
          if(!kind)throw new WorkspaceError("VALIDATION","Unsupported native relationship.",400);
          const found=(await client.query(
           "SELECT project_id,deleted,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities WHERE workspace_id=$1 AND entity_type=$2 AND entity_id=$3",
           [wsId,kind,id])).rows[0];
          if(!found||found.deleted||markedPrivate(found.payload)||(kind!=="project"&&found.project_id!==projectId))
            throw new WorkspaceError("VALIDATION","Native parent missing, private or belongs to another project.",409);
        }
        if(projectId&&!native.parents.some(p=>p.table==="projects")){
          const found=(await client.query("SELECT deleted,COALESCE(payload_exact,payload::json) AS payload FROM workspace_entities WHERE workspace_id=$1 AND entity_type='project' AND entity_id=$2",[wsId,projectId])).rows[0];
          if(!found||found.deleted||markedPrivate(found.payload))throw new WorkspaceError("VALIDATION","Native project parent unavailable.",409);
        }
      }
      const contentHash = raw.contentHash || sha256Json(payload);
      const baseVersion =
        typeof raw.baseVersion === "number" && Number.isFinite(raw.baseVersion) ? raw.baseVersion : 0;
      const clientMutationId =
        typeof raw.clientMutationId === "string" && raw.clientMutationId.trim()
          ? raw.clientMutationId.trim().slice(0, 160)
          : null;

      for(const [key,val] of Object.entries({entityType,entityId,projectId,deviceId,clientMutationId,contentHash}))requirePgIdentifier(val,key);
      const digest=clientMutationId?requestDigest([rawType,entityId,projectId,op,baseVersion,raw.contentHash||"",rawPayload]):"";
      const receipt=(status:MutationReceipt["status"],serverVersion:number,conflictId?:string,conflictResolved?:boolean)=>{
        if(clientMutationId)mutationReceipts.push({clientMutationId,entityType:rawType,entityId,op,baseVersion,
          contentHash:raw.contentHash||"",status,serverVersion,...(conflictId?{conflictId,conflictResolved:Boolean(conflictResolved)}:{})});
      };
      const remember=(version:number,conflict:string|null=null)=>{
        if(clientMutationId)pending.push({mutation:clientMutationId,digest,version,conflict});
      };
      const addConflict=(id:string,v:number,createdAt:string,resolved=false,resolution:SyncConflict["resolution"]=null)=>{
        conflicts.push({id,entityType,entityId,localVersion:baseVersion,remoteVersion:v,deviceId,
          reason:`Client baseVersion ${baseVersion} differs from server version ${v}`,resolved,resolution,createdAt});
        receipt("conflict",v,id,resolved);
      };
      if (clientMutationId) {
        const previous=prior.get(clientMutationId);
        if(previous){
          if(previous.request_digest!==digest)throw new WorkspaceError("MUTATION_ID_REUSED","Mutation ID already belongs to different content.",409);
          if(previous.conflict_id)addConflict(previous.conflict_id,previous.server_version,toIso(previous.created_at),previous.resolved,previous.resolution);
          else {skippedDuplicate++;receipt("duplicate",previous.server_version);}
          continue;
        }
        // Already committed using the pre-receipt protocol. Never reinterpret that old
        // acknowledgment against today's entity (it may have changed again).
        const old=(await client.query(
          `SELECT entity_type,entity_id,project_id,op,version,content_hash FROM sync_changes
           WHERE workspace_id=$1 AND device_id=$2 AND client_mutation_id=$3 LIMIT 1`,
          [wsId,deviceId,clientMutationId])).rows[0];
        if(old){
          if(old.entity_type!==entityType || old.entity_id!==entityId || old.project_id!==projectId || old.op!==op || old.version!==baseVersion+1
             || !raw.contentHash || old.content_hash!==raw.contentHash)
            throw new WorkspaceError("MUTATION_ID_REUSED","The legacy mutation cannot be verified against this request.",409);
          skippedDuplicate++;remember(old.version);receipt("duplicate",old.version);continue;
        }
      }

      // Lock existing entity row if present
      const existingRes = await client.query<{
        version: number;
        content_hash: string | null;
        payload: Record<string, unknown>;
        deleted: boolean;
      }>(
        `SELECT version, content_hash, COALESCE(payload_exact,payload::json) AS payload, deleted
         FROM workspace_entities
         WHERE workspace_id = $1 AND entity_type = $2 AND entity_id = $3
         FOR UPDATE`,
        [wsId, entityType, entityId],
      );

      const existing = existingRes.rows[0];
      if (existing) {
        // Exact same content hash & delete flag -> idempotent no-op
        const nativeSame=native&&op==="upsert"&&requestDigest(projectNative(entityType,existing.payload))===requestDigest(payload);
        if(native&&(native.immutable||existing.payload.locked_by_owner===1)&&!nativeSame&&!(op==="delete"&&existing.deleted))
          throw new WorkspaceError("FORBIDDEN","Immutable or owner-locked native record cannot be overwritten.",403);
        if (((native&&op==="upsert")?nativeSame:existing.content_hash === contentHash) && existing.deleted === (op === "delete")) {
          skippedDuplicate += 1;remember(existing.version);receipt("duplicate",existing.version);
          continue;
        }
        // Real conflict when client edited an older version
        if (baseVersion !== existing.version) {
          const local=pgPayload(payload), remote=pgPayload(existing.payload);
          const match=(await client.query(
            `SELECT id,created_at FROM sync_conflicts WHERE workspace_id=$1 AND entity_type=$2 AND entity_id=$3
              AND device_id=$4 AND base_version=$5 AND server_version=$6 AND resolved=FALSE AND duplicate_of IS NULL
              AND NOT EXISTS(SELECT 1 FROM sync_mutation_receipts r WHERE r.conflict_id=sync_conflicts.id)
              AND client_payload=$7::jsonb AND server_payload=$8::jsonb
              AND client_payload_exact::text IS NOT DISTINCT FROM $9 AND server_payload_exact::text IS NOT DISTINCT FROM $10
              ORDER BY created_at,id LIMIT 1`,
            [wsId,entityType,entityId,deviceId,baseVersion,existing.version,local.indexed,remote.indexed,local.exact,remote.exact])).rows[0];
          if(match){
            remember(existing.version,match.id);addConflict(match.id,existing.version,toIso(match.created_at));continue;
          }
          const conflictId = makeId("cnf");
          const at = new Date().toISOString();
          await client.query(
            `INSERT INTO sync_conflicts
             (id, workspace_id, entity_type, entity_id, device_id, base_version, server_version, client_payload, server_payload, resolved, created_at, client_payload_exact, server_payload_exact)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,FALSE,$10,$11::json,$12::json)`,
            [
              conflictId,
              wsId,
              entityType,
              entityId,
              deviceId,
              baseVersion,
              existing.version,
              local.indexed,remote.indexed,at,local.exact,remote.exact,
            ],
          );
          remember(existing.version,conflictId);addConflict(conflictId,existing.version,at);
          continue;
        }
      }

      if (!existing && baseVersion !== 0) throw new WorkspaceError("VERSION_CONFLICT","The base entity no longer exists.",409);
      // Lease metadata is server-owned. Desktop updates must never replace a live claim.
      if (entityType === "task" && (rawPayload.claim || (existing?.payload?.claim && Date.parse(String((existing.payload.claim as Record<string,unknown>).expiresAt)) > Date.now()))) {
        throw new WorkspaceError("CONFLICT","An active task lease must be updated through the task API.",409);
      }
      if (entityType === "rule" && input.principal && existing?.payload.precedence === "strict" && existing.payload.verification !== "unverified") assertScope(input.principal,"rules:activate_hard");
      if (existing && op !== "delete" && !native) {
        // Existing fields not represented by the native desktop projection (requirements,
        // associations, evidence, document revisions, etc.) must survive a desktop edit.
        const combined = {...existing.payload, ...rawPayload};
        const aliases: Record<string,string> = {project_id:"projectId",updated_at:"updatedAt",created_at:"createdAt",tags_json:"tags",parent_id:"parentId",source_type:"provenance",from_agent_id:"sourceAssistant",to_agent_id:"targetAssistant",prevention_rule:"preventionFix"};
        for (const [from,to] of Object.entries(aliases)) if (Object.hasOwn(rawPayload,from) && !Object.hasOwn(rawPayload,to)) combined[to]=rawPayload[from];
        if (entityType === "task") combined.claim = existing.payload.claim ?? null;
        payload = normalizeIncomingEntity(rawType,entityId,combined,now).payload;
        if (entityType === "document") {
          const versions = Array.isArray(existing.payload.versions) ? existing.payload.versions : [];
          if (payload.content !== existing.payload.content) {
            const revision = Number(existing.payload.currentVersion ?? 1)+1;
            payload.currentVersion = revision;
            payload.versions = [...versions,{version:revision,content:payload.content,summary:"Desktop revision",checksum:createHash("sha256").update(String(payload.content ?? "")).digest("hex"),updatedBy:deviceId,updatedAt:now}];
          }
        }
      }
      const nextVersion = existing ? existing.version + 1 : 1;
      const versionedPayload = op === "delete" ? payload : { ...payload, version: nextVersion };
      const stored=pgPayload(versionedPayload);

      await client.query(
        `INSERT INTO workspace_entities
         (workspace_id, entity_type, entity_id, project_id, version, deleted, deleted_at, origin_device_id, content_hash, payload, search_text, created_at, updated_at, payload_exact)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,NOW(),NOW(),$12::json)
         ON CONFLICT (workspace_id, entity_type, entity_id)
         DO UPDATE SET
           project_id = COALESCE(EXCLUDED.project_id, workspace_entities.project_id),
           version = EXCLUDED.version,
           deleted = EXCLUDED.deleted,
           deleted_at = EXCLUDED.deleted_at,
           origin_device_id = EXCLUDED.origin_device_id,
           content_hash = EXCLUDED.content_hash,
           payload = EXCLUDED.payload, payload_exact = EXCLUDED.payload_exact,
           search_text = EXCLUDED.search_text,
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
          stored.indexed,
          op === "delete" ? "" : pgIndexText(extractSearchText(entityType,payload)),stored.exact,
        ],
      );

      await client.query(
        `INSERT INTO sync_changes
         (workspace_id, entity_type, entity_id, project_id, op, version, device_id, client_mutation_id, content_hash, payload, created_at, payload_exact)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,NOW(),$11::json)`,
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
          stored.indexed,stored.exact,
        ],
      );
      accepted += 1;remember(nextVersion);receipt("accepted",nextVersion);
    }
    if(pending.length)await client.query(
      `INSERT INTO sync_mutation_receipts(workspace_id,device_id,mutation_id,request_digest,server_version,conflict_id)
       SELECT $1,$2,mutation,digest,version,conflict FROM jsonb_to_recordset($3::jsonb)
         AS r(mutation text,digest text,version integer,conflict text)`,[wsId,deviceId,JSON.stringify(pending)]);

    const seqRes = await client.query<{ current_seq: string }>(
      `SELECT COALESCE(MAX(seq), 0) AS current_seq FROM sync_changes WHERE workspace_id = $1`,
      [wsId],
    );
    const currentSeq = Number(seqRes.rows[0]?.current_seq ?? 0);
    await client.query(
      `UPDATE workspaces SET sync_seq = GREATEST(sync_seq, $2), updated_at = NOW() WHERE id = $1`,
      [wsId, currentSeq],
    );

    return { accepted, skippedDuplicate, conflicts, currentSeq, receiptVersion:1, mutationReceipts };
  }, wsId);
}

export async function pgPullSyncChanges(input: {
  workspaceId?: string;
  sinceSeq: number;
  projectId?: string;
  allowedNativeKinds?: string[];
  limit?: number;
  headOnly?: boolean;
  maxBytes?: number;
}) {
  const wsId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const since = Math.max(0, Math.floor(input.sinceSeq));
  let limit = Math.min(500, Math.max(1, input.limit ?? 200));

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

  if(input.maxBytes){
    // Size metadata only: avoid materializing hundreds of large TOAST values in Node
    // before page selection. PostgreSQL's rendered JSONB includes spaces, so this is a conservative budget.
    const sizes=await pgQuery<{bytes:number}>("SELECT octet_length(COALESCE(payload_exact::text,payload::text)) AS bytes FROM sync_changes WHERE workspace_id=$1 AND seq>$2 AND seq<=$3 AND ($4::text IS NULL OR project_id=$4) ORDER BY seq LIMIT $5",[wsId,since,currentSeq,input.projectId??null,limit]);
    let n=0,bytes=0;for(const row of sizes.rows){if(n>0&&bytes+row.bytes+512>input.maxBytes)break;if(n===0&&row.bytes>input.maxBytes*2)throw new WorkspaceError("SYNC_RECORD_TOO_LARGE","Record exceeds the negotiated transport limit; cursor unchanged.",413);bytes+=row.bytes+512;n++;}
    if(n>0)limit=n;
  }
  const changeQuery = input.projectId
    ? pgQuery<{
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
        `SELECT seq, entity_type, entity_id, project_id, op, version, device_id, COALESCE(payload_exact,payload::json) AS payload, created_at
         FROM sync_changes
         WHERE workspace_id = $1 AND project_id = $2 AND seq > $3 AND seq <= $5
           AND NOT(entity_type=ANY($6::text[]))
         ORDER BY seq ASC
         LIMIT $4`,
        [wsId, input.projectId, since, limit, currentSeq, input.allowedNativeKinds ? NATIVE_KINDS.filter(k=>!input.allowedNativeKinds!.includes(k)):[]],
      )
    : pgQuery<{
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
        `SELECT seq, entity_type, entity_id, project_id, op, version, device_id, COALESCE(payload_exact,payload::json) AS payload, created_at
         FROM sync_changes
         WHERE workspace_id = $1 AND seq > $2 AND seq <= $4
         ORDER BY seq ASC
         LIMIT $3`,
        [wsId, since, limit, currentSeq],
      );

  const [changesRes, conflictsRes] = await Promise.all([
    changeQuery,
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
              resolved, resolution, created_at
       FROM sync_conflicts
       WHERE workspace_id = $1 AND resolved = FALSE AND duplicate_of IS NULL
       ORDER BY created_at DESC
       LIMIT 100`,
      [wsId],
    ),
  ]);

  return {
    schemaVersion: 2,
    currentSeq,
    nextSeq: changesRes.rows.length ? Number(changesRes.rows[changesRes.rows.length-1]!.seq) : currentSeq,
    hasMore: changesRes.rows.length >= limit && Number(changesRes.rows[changesRes.rows.length-1]!.seq) < currentSeq,
    changes: changesRes.rows.map((r) => ({
      seq: Number(r.seq),
      entityType: r.entity_type,
      entityId: r.entity_id,
      projectId: r.project_id,
      op: r.op,
      version: r.version,
      deviceId: r.device_id,
      payload: r.payload,
      at: toIso(r.created_at),
    })),
    conflicts: (input.projectId ? [] : conflictsRes.rows).map((c) => ({
      id: c.id,
      entityType: c.entity_type,
      entityId: c.entity_id,
      localVersion: c.base_version,
      remoteVersion: c.server_version,
      deviceId: c.device_id,
      reason: `Client baseVersion ${c.base_version} < server version ${c.server_version}`,
      resolved: c.resolved,
      resolution: c.resolution,
      createdAt: toIso(c.created_at),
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
  let intelligence = 0;
  for (const k of INTELLIGENCE_ENTITY_TYPES) intelligence += map[k] ?? 0;

  return {
    projects: map.project ?? 0,
    tasks: map.task ?? 0,
    memories: map.memory ?? 0,
    documents: map.document ?? 0,
    docs: map.document ?? 0,
    rules: map.rule ?? 0,
    skills: map.skill ?? 0,
    lessons: map.lesson ?? 0,
    failures: map.mistake ?? 0,
    mistakes: map.mistake ?? 0,
    decisions: map.decision ?? 0,
    handoffs: map.handoff ?? 0,
    checkpoints: map.checkpoint ?? 0,
    channels: map.channel ?? 0,
    messages: map.message ?? 0,
    databases: map.database ?? 0,
    artifacts: map.artifact ?? 0,
    intelligence,
  };
}

export async function pgListEntities(input: {
  workspaceId?: string;
  entityType: string;
  projectId?: string;
  limit?: number;
}): Promise<PgEntityRow[]> {
  return pgListEntitiesByTypes({
    workspaceId: input.workspaceId,
    entityTypes: [input.entityType],
    projectId: input.projectId,
    limit: input.limit,
  });
}

export async function pgUpsertDevice(
  input: DesktopDeviceRecord,
  workspaceId = DEFAULT_WORKSPACE_ID,
): Promise<DesktopDeviceRecord> {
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
