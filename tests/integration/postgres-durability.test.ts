import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ConnectionsStore, FIRST_PARTY_DESKTOP_CLIENT_ID } from "@/lib/connections/store";
import { handleMcpRpc } from "@/lib/mcp/server";
import { getPrivateObject, putPrivateObject } from "@/lib/storage/blob";
import { closePgPoolForTests, isPostgresConfigured, pgHealthCheck, pgQuery } from "@/lib/storage/pg";
import { pgGetStoredObject, pgInsertStoredObject } from "@/lib/storage/pg-sync-repo";
import { gatewayExecute } from "@/lib/workspace/gateway";
import { WorkspaceStore } from "@/lib/workspace/store";

const runPg = isPostgresConfigured();
const describePg = runPg ? describe : describe.skip;

describePg("PostgreSQL 17 Multi-Instance ACID Durability & Sync Certification", () => {
  const tempDirs: string[] = [];

  beforeEach(async () => {
    await pgHealthCheck();
    // Clean isolated test database rows between test cases (NEVER runs against production!).
    await pgQuery(
      "TRUNCATE TABLE sync_changes, sync_conflicts, workspace_entities, stored_objects, audit_log, workspace_events, desktop_devices, oauth_codes, oauth_clients, connections CASCADE",
    );
    await pgQuery(
      "UPDATE workspaces SET sync_seq = 0, task_counters = '{}'::jsonb, saved_searches = '[]'::jsonb WHERE id = 'ws_default'",
    );
    // Re-seed default #general channel
    await pgQuery(
      `INSERT INTO workspace_entities (workspace_id, entity_type, entity_id, project_id, version, deleted, origin_device_id, content_hash, payload, search_text)
       VALUES ('ws_default', 'channel', 'chn_general', NULL, 1, FALSE, 'cloud', 'seed_chn_general_v1',
               jsonb_build_object('id','chn_general','slug','general','name','general','description','Workspace-wide coordination','kind','general','projectId',NULL,'unreadCount',0,'createdAt',NOW(),'updatedAt',NOW()),
               'general Workspace-wide coordination')
       ON CONFLICT DO NOTHING`,
    );
  });

  afterAll(async () => {
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
    await closePgPoolForTests();
  });

  it("persists all entities, connections, OAuth clients & devices across independent multi-instance cold starts", async () => {
    const health = await pgHealthCheck();
    expect(health.ok).toBe(true);
    expect(health.appliedMigrations).toContain("001_unrift_cloud_schema");
    expect(health.appliedMigrations).toContain("002_workspace_meta_and_fts");

    // Serverless Instance 1 writes everything
    const ws1 = new WorkspaceStore({ filePath: null, mode: "postgres" });
    const conns1 = new ConnectionsStore({ filePath: null, mode: "postgres" });

    const issued = await conns1.createConnection({
      name: "Instance 1 MCP Agent",
      category: "desktop",
      hostId: "claude-code",
      method: "remote-mcp",
      profile: "full_workspace",
    });
    const prj = await ws1.createProject({
      name: "Postgres Multi-Instance Cert",
      objective: "Verify ACID durability across serverless instances",
      requirements: ["Zero RAM loss", "Multi-instance consistency"],
    });
    const task = await ws1.createTask({
      projectId: prj.id,
      title: "Persist task in Postgres 17",
      acceptanceCriteria: ["Survives instance restart"],
    });
    const mem = await ws1.createIntelligence({
      kind: "memory",
      title: "Postgres Memory",
      content: "Durable memory written by Instance 1",
      projectId: prj.id,
      verification: "verified",
    });
    const cp = await ws1.createCheckpoint({
      projectId: prj.id,
      label: "CP-PG-1",
      summary: "All records committed to Postgres 17",
      verificationPassed: true,
    });
    await ws1.createHandoff({
      projectId: prj.id,
      taskId: task.id,
      sourceAssistant: "Instance-1",
      targetAssistant: "Instance-2",
      completedActions: ["Created project, task, memory, checkpoint"],
      currentState: "Ready for Instance 2 pickup",
      modifiedFiles: ["lib/workspace/store.ts"],
      repoRefs: [],
      commitIds: [],
      uncommittedRefs: [],
      commandsExecuted: [],
      verificationResults: ["PG17 ACID OK"],
      unresolvedIssues: [],
      knownRisks: [],
      nextSteps: ["Read from brand-new instance"],
      requiredPermissions: [],
      knowledgeRefs: [mem.id],
      checkpointId: cp.id,
    });

    // Brand-new Serverless Instance 2 (zero shared RAM!) reads immediately from Postgres
    const ws2 = new WorkspaceStore({ filePath: null, mode: "postgres" });
    const conns2 = new ConnectionsStore({ filePath: null, mode: "postgres" });

    const auth2 = await conns2.authenticateToken(issued.accessToken);
    expect(auth2.connection.id).toBe(issued.connection.id);

    const ctxRpc = await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "unrift_bootstrap", arguments: { projectId: prj.id } },
      },
      ws2,
      auth2.connection,
      auth2.principal,
    );
    const bundle = (ctxRpc.body?.result as { structuredContent: { project: { id: string }; latestCheckpoint: { id: string }; latestHandoff: { currentState: string }; knowledge: { id: string }[] } }).structuredContent;
    expect(bundle.project.id).toBe(prj.id);
    expect(bundle.latestCheckpoint.id).toBe(cp.id);
    expect(bundle.latestHandoff.currentState).toBe("Ready for Instance 2 pickup");
    expect(bundle.knowledge.some((k) => k.id === mem.id)).toBe(true);

    // Indexed PostgreSQL GIN FTS search finds records
    const hits = await ws2.search("Durable memory", {}, auth2.principal);
    expect(hits.some((h) => h.id === mem.id)).toBe(true);

    // Snapshot export from PostgreSQL verifies & restores cleanly to isolated file store
    const snap = await ws2.exportSnapshot();
    expect(WorkspaceStore.verifySnapshot(snap)).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "unrift-pg-snap-"));
    tempDirs.push(dir);
    const restored = await WorkspaceStore.restoreToIsolated(snap, join(dir, "restored.json"));
    expect((await restored.listProjects()).map((p) => p.id)).toContain(prj.id);
  });

  it("enforces atomic concurrency on parallel task claims and OAuth PKCE code replay races", async () => {
    const wsA = new WorkspaceStore({ filePath: null, mode: "postgres" });
    const wsB = new WorkspaceStore({ filePath: null, mode: "postgres" });
    const conns = new ConnectionsStore({ filePath: null, mode: "postgres" });

    const prj = await wsA.createProject({ name: "Race Lab" });
    const task = await wsA.createTask({ projectId: prj.id, title: "Exclusive Claim Target" });

    // Parallel claim race across two independent store instances -> strictly 1 winner, 1 conflict
    const results = await Promise.allSettled([
      wsA.claimTask(task.id, "ast_1", "Agent 1", 60_000),
      wsB.claimTask(task.id, "ast_2", "Agent 2", 60_000),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Parallel OAuth PKCE S256 code exchange replay race -> strictly 1 winner, 4 rejections!
    const issued = await conns.createConnection({
      name: "Desktop PKCE",
      category: "desktop",
      hostId: FIRST_PARTY_DESKTOP_CLIENT_ID,
      method: "oauth",
      profile: "full_workspace",
    });
    const verifier = "pkce_verifier_high_entropy_string_0123456789abcdef";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const code = await conns.createOAuthCode({
      clientId: FIRST_PARTY_DESKTOP_CLIENT_ID,
      connectionId: issued.connection.id,
      redirectUri: "http://127.0.0.1:41234/oauth/callback",
      codeChallenge: challenge,
      scopes: issued.connection.scopes,
    });

    const race = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        conns.exchangeOAuthCode({
          code,
          clientId: FIRST_PARTY_DESKTOP_CLIENT_ID,
          redirectUri: "http://127.0.0.1:41234/oauth/callback",
          codeVerifier: verifier,
        }),
      ),
    );
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.filter((r) => r.status === "rejected")).toHaveLength(4);
  });

  it("unifies Desktop snake_case sync pushes with Cloud UI/API/MCP, tombstones, conflicts & atomic device revocation", async () => {
    const ws = new WorkspaceStore({ filePath: null, mode: "postgres" });
    const conns = new ConnectionsStore({ filePath: null, mode: "postgres" });

    // Register desktop device twice with same installationId -> strictly 1 device row
    const issued = await conns.createConnection({
      name: "Linux Workstation",
      category: "desktop",
      hostId: FIRST_PARTY_DESKTOP_CLIENT_ID,
      method: "oauth",
      profile: "full_workspace",
    });
    const d1 = await conns.registerDesktopDevice({
      connectionId: issued.connection.id,
      installationId: "inst_dedup_pg_1",
      accountName: "Dollan",
      accountEmail: "owner@example.com",
      name: "Linux Workstation",
      platform: "linux",
      appVersion: "1.0.5",
    });
    const d2 = await conns.registerDesktopDevice({
      connectionId: issued.connection.id,
      installationId: "inst_dedup_pg_1",
      accountName: "Dollan",
      accountEmail: "owner@example.com",
      name: "Linux Workstation",
      platform: "linux",
      appVersion: "1.0.6",
    });
    expect(d2.id).toBe(d1.id);
    expect(await conns.listDesktopDevices()).toHaveLength(1);

    // Push Desktop snake_case records through unified pushSyncChanges
    const pushRes = await ws.pushSyncChanges(d1.id, [
      {
        entityType: "project",
        entityId: "prj_desk_sync_1",
        projectId: "prj_desk_sync_1",
        op: "upsert",
        baseVersion: 0,
        clientMutationId: "mut_prj_1",
        payload: { id: "prj_desk_sync_1", slug: "desk-sync", name: "Desktop Synced Project", description: "Created on Desktop" },
      },
      {
        entityType: "memory",
        entityId: "mem_desk_sync_1",
        projectId: "prj_desk_sync_1",
        op: "upsert",
        baseVersion: 0,
        clientMutationId: "mut_mem_1",
        payload: { id: "mem_desk_sync_1", project_id: "prj_desk_sync_1", title: "Desktop Core Memory", content: "Visible in Cloud immediately with identical ID" },
      },
    ]);
    expect(pushRes.accepted).toBe(2);

    // Immediately visible in Cloud WorkspaceStore & Gateway with identical IDs!
    const auth = await conns.authenticateToken(issued.accessToken);
    const prj = (await gatewayExecute(ws, "project.get", { projectId: "prj_desk_sync_1" }, auth.principal)) as { id: string; name: string };
    expect(prj.id).toBe("prj_desk_sync_1");
    expect(prj.name).toBe("Desktop Synced Project");

    const mems = (await gatewayExecute(ws, "memory.list", { projectId: "prj_desk_sync_1" }, auth.principal)) as { id: string; title: string }[];
    expect(mems.some((m) => m.id === "mem_desk_sync_1" && m.title === "Desktop Core Memory")).toBe(true);

    // Stale baseVersion creates real conflict without overwriting newer server version
    await ws.updateProject("prj_desk_sync_1", { objective: "Cloud authoritative v2" });
    const conflictPush = await ws.pushSyncChanges(d1.id, [
      {
        entityType: "project",
        entityId: "prj_desk_sync_1",
        baseVersion: 1,
        payload: { id: "prj_desk_sync_1", name: "Desktop Synced Project", objective: "Stale offline edit" },
      },
    ]);
    expect(conflictPush.conflicts).toHaveLength(1);
    expect((await ws.getProject("prj_desk_sync_1")).objective).toBe("Cloud authoritative v2");

    // Delete tombstone hides record from active queries & emits op="delete" in sync feed
    const delRes = await ws.pushSyncChanges(d1.id, [
      { entityType: "memory", entityId: "mem_desk_sync_1", op: "delete", baseVersion: 0, payload: { id: "mem_desk_sync_1" } },
    ]);
    expect(delRes.accepted).toBe(1);
    expect((await ws.listIntelligence({ projectId: "prj_desk_sync_1" })).some((i) => i.id === "mem_desk_sync_1")).toBe(false);
    const feed = await ws.getSyncState(0);
    expect(feed.changes.some((c) => c.entityId === "mem_desk_sync_1" && c.op === "delete")).toBe(true);

    // Atomic device revocation immediately blocks Bearer auth
    await conns.revokeDesktopDevice(d1.id);
    await expect(conns.authenticateToken(issued.accessToken)).rejects.toMatchObject({ status: 401 });
  });

  it("enforces project isolation in Postgres search and verifies private Blob object persistence", async () => {
    const ws = new WorkspaceStore({ filePath: null, mode: "postgres" });
    const conns = new ConnectionsStore({ filePath: null, mode: "postgres" });

    const p1 = await ws.createProject({ name: "Alpha Allowed" });
    const p2 = await ws.createProject({ name: "Beta Restricted" });
    await ws.createIntelligence({ kind: "memory", title: "Alpha Secret KeywordZ", content: "Allowed content KeywordZ", projectId: p1.id });
    await ws.createIntelligence({ kind: "memory", title: "Beta Secret KeywordZ", content: "Restricted content KeywordZ", projectId: p2.id });

    const scoped = await conns.createConnection({
      name: "Scoped Bot",
      category: "agent",
      hostId: "custom",
      method: "api",
      profile: "full_workspace",
      allowedProjectIds: [p1.id],
    });
    const scopedAuth = await conns.authenticateToken(scoped.accessToken);
    const hits = await ws.search("KeywordZ", {}, scopedAuth.principal);
    expect(hits.every((h) => h.projectId !== p2.id)).toBe(true);
    expect(hits.some((h) => h.projectId === p1.id)).toBe(true);
    await expect(ws.getProject(p2.id, scopedAuth.principal)).rejects.toMatchObject({ status: 403 });

    // Private Blob upload + stored_objects + download round-trip
    const blobDir = mkdtempSync(join(tmpdir(), "unrift-blob-cert-"));
    tempDirs.push(blobDir);
    const prevBlobDir = process.env.UNRIFT_BLOB_LOCAL_DIR;
    process.env.UNRIFT_BLOB_LOCAL_DIR = blobDir;
    try {
      const sample = Buffer.from("UNRIFT private artifact payload verified via SHA-256");
      const meta = await putPrivateObject({
        workspaceId: "ws_default",
        filename: "cert-report.txt",
        contentType: "text/plain",
        bytes: sample,
      });
      await pgInsertStoredObject({
        id: "art_blob_cert_1",
        projectId: p1.id,
        storageProvider: meta.provider,
        objectKey: meta.objectKey,
        filename: "cert-report.txt",
        mimeType: "text/plain",
        sizeBytes: meta.sizeBytes,
        sha256: meta.sha256,
      });
      const storedRow = await pgGetStoredObject("art_blob_cert_1");
      expect(storedRow?.sha256).toBe(meta.sha256);
      const downloaded = await getPrivateObject({
        provider: storedRow!.storage_provider,
        objectKey: storedRow!.object_key,
      });
      expect(downloaded.equals(sample)).toBe(true);
    } finally {
      if (prevBlobDir === undefined) delete process.env.UNRIFT_BLOB_LOCAL_DIR;
      else process.env.UNRIFT_BLOB_LOCAL_DIR = prevBlobDir;
    }
  });
});
