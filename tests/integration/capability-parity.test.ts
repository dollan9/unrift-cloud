import { describe, expect, it } from "vitest";
import { FULL_WORKSPACE_SCOPES, PROTECTED_SCOPES, scopesForProfile, stripProtectedScopes } from "@/lib/connections/permissions";
import { ConnectionsStore } from "@/lib/connections/store";
import { handleMcpRpc } from "@/lib/mcp/server";
import { GATEWAY_CAPABILITIES, gatewayExecute, gatewaySchema, gatewaySearch } from "@/lib/workspace/gateway";
import { OWNER_PRINCIPAL } from "@/lib/workspace/security";
import { WorkspaceStore } from "@/lib/workspace/store";

/**
 * Automated AI Capability Parity & Notion/Linear/Slack/AI-Native Suite.
 * Ensures every ordinary human workspace operation has an authorized machine equivalent
 * with identical validation, revision checks, and scope enforcement.
 */
describe("AI Capability Parity & Notion/Linear/Slack/AI-Native Certification", () => {
  const REQUIRED_HUMAN_PARITY_OPS = [
    "workspace.overview",
    "workspace.search",
    "project.list",
    "project.get",
    "project.create",
    "project.update",
    "project.archive",
    "project.discover",
    "project.context",
    "project.changes_since",
    "milestone.list",
    "milestone.create",
    "task.list",
    "task.get",
    "task.create",
    "task.update",
    "task.delete",
    "task.claim",
    "task.heartbeat",
    "task.release",
    "task.comment",
    "task.evidence",
    "doc.list",
    "doc.get",
    "doc.get_section",
    "doc.create",
    "doc.update",
    "doc.patch_section",
    "doc.delete",
    "knowledge.search",
    "knowledge.contribute",
    "knowledge.supersede",
    "memory.list",
    "rules.list",
    "rules.propose",
    "skills.list",
    "mistakes.list",
    "database.list",
    "database.query",
    "database.create",
    "database.property.add",
    "database.record.create",
    "database.record.update",
    "database.record.delete",
    "channel.list",
    "channel.create",
    "channel.messages",
    "channel.post",
    "channel.message.edit",
    "channel.message.delete",
    "channel.promote",
    "checkpoint.list",
    "checkpoint.create",
    "handoff.list",
    "handoff.latest",
    "handoff.create",
    "artifact.list",
    "artifact.register",
    "automation.list",
    "automation.create",
    "approval.list",
    "approval.request",
    "analytics.get",
    "sync.pull",
    "sync.push",
    "audit.list",
    "diagnostics",
  ] as const;

  it("exposes every required human workspace operation through GATEWAY_CAPABILITIES with valid schemas and non-protected scopes", () => {
    const opSet = new Set(GATEWAY_CAPABILITIES.map((c) => c.op));
    for (const op of REQUIRED_HUMAN_PARITY_OPS) {
      expect(opSet.has(op), `Missing gateway parity op: ${op}`).toBe(true);
      const cap = gatewaySchema(op);
      expect(cap?.schema, `Missing JSON schema for ${op}`).toBeTruthy();
      expect(PROTECTED_SCOPES.has(cap!.scope), `Op ${op} must not require a protected scope`).toBe(false);
      expect(FULL_WORKSPACE_SCOPES.includes(cap!.scope), `FULL_WORKSPACE_SCOPES missing ${cap!.scope} for ${op}`).toBe(true);
    }
    expect(gatewaySearch("discover").some((c) => c.op === "project.discover")).toBe(true);
    expect(gatewaySearch("section").some((c) => c.op === "doc.patch_section")).toBe(true);
    expect(stripProtectedScopes([...FULL_WORKSPACE_SCOPES, "account:admin", "secrets:read"])).toEqual([...FULL_WORKSPACE_SCOPES]);
  });

  it("grants Full Access every advertised gateway scope without widening other profiles", async () => {
    const store = new ConnectionsStore({ filePath: null, mode: "memory" });
    for (const profile of ["full_workspace", "collaborator", "readonly", "custom"] as const) {
      const issued = await store.createConnection({
        name: profile,
        category: "agent",
        hostId: "custom-agent",
        method: "api",
        profile,
        customScopes: ["integrations:read", "secrets:read", "account:admin"],
        allowedProjectIds: ["prj_authorized"],
      });
      const { principal } = await store.authenticateToken(issued.accessToken);
      expect(principal.allowedProjectIds).toEqual(["prj_authorized"]);
      expect(principal.role).toBe("assistant");
      for (const scope of PROTECTED_SCOPES) expect(principal.scopes).not.toContain(scope);
      if (profile === "full_workspace") {
        expect(GATEWAY_CAPABILITIES.filter(cap => !principal.scopes.includes(cap.scope))).toEqual([]);
      } else {
        expect(principal.scopes).not.toContain("integrations:execute");
      }
    }
    expect(scopesForProfile("custom", ["integrations:execute", "secrets:read"])).toEqual(["integrations:execute"]);
  });

  it("verifies Notion-class docs (parentId, [[backlinks]], section read/patch + expectedVersion, delete) & Databases (rollup, formula, query)", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const project = await store.createProject({ name: "Architecture Specs" });

    const parent = (await gatewayExecute(
      store,
      "doc.create",
      {
        projectId: project.id,
        title: "System Architecture",
        content: "# Overview\nInitial overview.\n\n## Storage\nUses PostgreSQL 17.\n\nSee [[Sync Protocol]].",
      },
      OWNER_PRINCIPAL,
    )) as { id: string; backlinks: string[]; currentVersion: number };
    expect(parent.backlinks).toEqual(["Sync Protocol"]);

    const child = (await gatewayExecute(
      store,
      "doc.create",
      {
        projectId: project.id,
        parentId: parent.id,
        title: "Sync Protocol",
        content: "# Protocol\nDelta sync with tombstones referencing [[System Architecture]].",
      },
      OWNER_PRINCIPAL,
    )) as { id: string; parentId: string };
    expect(child.parentId).toBe(parent.id);

    const sec = (await gatewayExecute(
      store,
      "doc.get_section",
      { id: parent.id, heading: "Storage" },
      OWNER_PRINCIPAL,
    )) as { body: string };
    expect(sec.body).toContain("PostgreSQL 17");

    // Stale revision must fail with HTTP 409 CONFLICT
    await expect(
      gatewayExecute(
        store,
        "doc.patch_section",
        { id: parent.id, heading: "Storage", content: "Updated", expectedVersion: 99 },
        OWNER_PRINCIPAL,
      ),
    ).rejects.toMatchObject({ status: 409 });

    const patched = (await gatewayExecute(
      store,
      "doc.patch_section",
      {
        id: parent.id,
        heading: "Storage",
        content: "Uses PostgreSQL 17 with GIN FTS.",
        expectedVersion: 1,
        summary: "Added GIN FTS note",
      },
      OWNER_PRINCIPAL,
    )) as { currentVersion: number; content: string };
    expect(patched.currentVersion).toBe(2);
    expect(patched.content).toContain("GIN FTS");

    await gatewayExecute(store, "doc.delete", { id: child.id }, OWNER_PRINCIPAL);
    expect((await store.listDocs({ projectId: project.id })).map((d) => d.id)).toEqual([parent.id]);

    // Databases: related DB + rollup + formula + query + record delete
    const itemsDb = await store.createDatabase({
      name: "Work Items",
      projectId: project.id,
      properties: [
        { id: "title", name: "Title", type: "text" },
        { id: "points", name: "Points", type: "number" },
      ],
    });
    const r1 = await store.addDatabaseRecord(itemsDb.id, { title: "A", points: 3 });
    const r2 = await store.addDatabaseRecord(itemsDb.id, { title: "B", points: 5 });

    const sprintDb = await store.createDatabase({
      name: "Sprints",
      projectId: project.id,
      properties: [
        { id: "title", name: "Title", type: "text" },
        { id: "items", name: "Items", type: "relation", relationDbId: itemsDb.id },
        { id: "total_pts", name: "Total Points", type: "rollup", rollupRelationPropertyId: "items", rollupTargetPropertyId: "points", rollupAggregation: "sum" },
        { id: "double_pts", name: "Double Points", type: "formula", formulaExpression: "total_pts * 2" },
      ],
    });
    const s1 = await store.addDatabaseRecord(sprintDb.id, { title: "Sprint 1", items: [r1.id, r2.id] });
    const queried = (await gatewayExecute(store, "database.query", { dbId: sprintDb.id }, OWNER_PRINCIPAL)) as {
      records: { id: string; values: Record<string, unknown> }[];
    };
    expect(queried.records[0]?.values.total_pts).toBe(8);
    expect(queried.records[0]?.values.double_pts).toBe(16);

    await gatewayExecute(store, "database.record.delete", { dbId: sprintDb.id, recordId: s1.id }, OWNER_PRINCIPAL);
    const afterDel = (await gatewayExecute(store, "database.query", { dbId: sprintDb.id }, OWNER_PRINCIPAL)) as { total: number };
    expect(afterDel.total).toBe(0);
  });

  it("verifies Linear dependency enforcement, Slack edit/delete/cursor pagination & AI-native discover/changes_since via MCP", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const conns = new ConnectionsStore({ filePath: null, mode: "memory" });
    const issued = await conns.createConnection({
      name: "Parity MCP Agent",
      category: "agent",
      hostId: "claude-code",
      method: "remote-mcp",
      profile: "full_workspace",
    });
    const auth = await conns.authenticateToken(issued.accessToken);

    const p1 = await store.createProject({
      name: "UNRIFT Engine",
      objective: "Build local-first Rust intelligence core",
      repoRefs: [{ url: "https://github.com/dollan9/unrift", provider: "github", localPath: "/work/unrift" }],
    });
    await store.createProject({ name: "Marketing Blog", objective: "Static landing copy" });

    // MCP unrift_discover_project finds exact project via repoUrl or natural language
    const discRpc = await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "unrift_discover_project", arguments: { repoUrl: "github.com/dollan9/unrift" } },
      },
      store,
      auth.connection,
      auth.principal,
    );
    const disc = (discRpc.body?.result as { structuredContent: { recommendedProjectId: string } }).structuredContent;
    expect(disc.recommendedProjectId).toBe(p1.id);

    const beforeSeq = (await store.health()).syncSeq;
    const t1 = await store.createTask({ projectId: p1.id, title: "Prereq task" });
    const t2 = await store.createTask({ projectId: p1.id, title: "Dependent task", dependencyIds: [t1.id] });

    // Enforced dependency check blocks premature claim/done
    await expect(store.claimTask(t2.id, "ast_1", "Bot", 60_000, OWNER_PRINCIPAL, { enforceDependencies: true })).rejects.toMatchObject({ status: 409 });
    await store.updateTask(t1.id, { status: "done" });
    const claimedT2 = await store.claimTask(t2.id, "ast_1", "Bot", 60_000, OWNER_PRINCIPAL, { enforceDependencies: true });
    expect(claimedT2.claim?.assistantId).toBe("ast_1");

    // Slack edit/delete/cursor pagination
    const m1 = await store.postMessage({ channelId: "general", body: "Initial update" });
    const m2 = await store.postMessage({ channelId: "general", body: "Second update", threadRootId: m1.message.id });
    await gatewayExecute(store, "channel.message.edit", { messageId: m1.message.id, body: "Edited update" }, auth.principal);
    const afterCursor = (await gatewayExecute(store, "channel.messages", { channelId: "general", afterId: m1.message.id }, auth.principal)) as { id: string }[];
    expect(afterCursor.map((m) => m.id)).toEqual([m2.message.id]);
    await gatewayExecute(store, "channel.message.delete", { messageId: m2.message.id }, auth.principal);
    const remaining = (await gatewayExecute(store, "channel.messages", { channelId: "general" }, auth.principal)) as { body: string }[];
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.body).toBe("Edited update");

    // MCP unrift_changes_since returns compact delta
    const deltaRpc = await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "unrift_changes_since", arguments: { projectId: p1.id, sinceSeq: beforeSeq } },
      },
      store,
      auth.connection,
      auth.principal,
    );
    const delta = (deltaRpc.body?.result as { structuredContent: { changeCount: number; summary: { tasksChanged: number } } }).structuredContent;
    expect(delta.changeCount).toBeGreaterThanOrEqual(2);
    expect(delta.summary.tasksChanged).toBeGreaterThanOrEqual(2);
  });
});
