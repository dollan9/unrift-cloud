import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gatewayExecute, gatewaySearch } from "@/lib/workspace/gateway";
import { OWNER_PRINCIPAL } from "@/lib/workspace/security";
import { WorkspaceStore } from "@/lib/workspace/store";
import { WorkspaceError, type Principal } from "@/lib/workspace/types";

const dirs: string[] = [];
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "unrift-cert-"));
  dirs.push(dir);
  return join(dir, "workspace.json");
}

const ASSISTANT_A: Principal = {
  id: "ast_codex",
  name: "Codex (simulated)",
  role: "assistant",
  allowedProjectIds: null,
  scopes: ["*"],
};

const ASSISTANT_B: Principal = {
  id: "ast_claude",
  name: "Claude Code (simulated)",
  role: "assistant",
  allowedProjectIds: null,
  scopes: ["*"],
};

describe("UNRIFT Cloud Certification Suite", () => {
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it("Scenario 1: full cross-assistant continuation across simulated service restart", async () => {
    const file = tempFile();
    const storeA = new WorkspaceStore({ filePath: file, mode: "file" });

    // Assistant A creates project, requirements, tasks, claims, artifacts, decisions, knowledge, mistake, checkpoint, handoff
    const project = await storeA.createProject(
      {
        name: "Website Relaunch",
        objective: "Ship fast, verified public site",
        requirements: ["LCP < 1.5s", "Dark and light parity"],
      },
      ASSISTANT_A,
    );
    const t1 = await storeA.createTask(
      {
        projectId: project.id,
        title: "Build hero section",
        acceptanceCriteria: ["Typecheck passes", "Screenshot verified"],
      },
      ASSISTANT_A,
    );
    const t2 = await storeA.createTask(
      { projectId: project.id, title: "Configure caching headers" },
      ASSISTANT_A,
    );

    const claimed = await storeA.claimTask(t1.id, ASSISTANT_A.id, ASSISTANT_A.name, 60_000, ASSISTANT_A);
    expect(claimed.claim?.leaseToken).toBeTruthy();

    await storeA.registerArtifact(
      {
        projectId: project.id,
        name: "hero.tsx",
        location: "git",
        pathOrUrl: "components/hero.tsx",
        branch: "feat/hero",
        commitSha: "abc1234",
      },
      ASSISTANT_A,
    );
    await storeA.createIntelligence(
      {
        kind: "decision",
        title: "Use hairline borders over shadows",
        content: "Keeps UI dense and crisp in both dark and light modes.",
        projectId: project.id,
        verification: "verified",
      },
      ASSISTANT_A,
    );
    await storeA.createIntelligence(
      {
        kind: "software",
        title: "Stale-while-revalidate scan cache",
        content: "Never block /overview on cold full-tree cloud walks.",
        scope: "global",
        verification: "verified",
      },
      ASSISTANT_A,
    );
    await storeA.createIntelligence(
      {
        kind: "mistake",
        title: "Sequential HiDrive scan timeout",
        content: "12.5k files caused 22.5s freeze and 502.",
        preventionFix: "Use bounded parallel scan + disk-persisted SWR cache.",
        scope: "global",
        verification: "verified",
      },
      ASSISTANT_A,
    );
    await storeA.createIntelligence(
      {
        kind: "rule",
        title: "Verify before marking done",
        content: "Require passing evidence before closing tasks with criteria.",
        scope: "global",
        precedence: "strict",
        verification: "verified",
      },
      ASSISTANT_A,
    );
    await storeA.createIntelligence(
      {
        kind: "skill",
        title: "swr-caching",
        content: "Return stale snapshot immediately while refreshing in background.",
        scope: "global",
        verification: "verified",
      },
      ASSISTANT_A,
    );

    const cp = await storeA.createCheckpoint(
      {
        projectId: project.id,
        label: "Hero markup complete",
        summary: "Layout done; needs verification evidence + caching headers.",
        branch: "feat/hero",
        commitSha: "abc1234",
        verificationPassed: true,
      },
      ASSISTANT_A,
    );
    await storeA.createHandoff(
      {
        projectId: project.id,
        taskId: t1.id,
        sourceAssistant: ASSISTANT_A.name,
        targetAssistant: ASSISTANT_B.name,
        completedActions: ["Implemented hero layout"],
        currentState: "Awaiting evidence and caching task. Secret Bearer supersecretvalue1234567890",
        modifiedFiles: ["components/hero.tsx"],
        repoRefs: ["https://github.com/example/site"],
        commitIds: ["abc1234"],
        uncommittedRefs: [],
        commandsExecuted: ["npm run typecheck"],
        verificationResults: ["typecheck passed"],
        unresolvedIssues: [],
        knownRisks: ["Cold scan latency"],
        nextSteps: ["Submit evidence for hero task", "Complete caching headers"],
        requiredPermissions: ["project:write"],
        knowledgeRefs: [],
        checkpointId: cp.id,
      },
      ASSISTANT_A,
    );
    await storeA.releaseTask(t1.id, ASSISTANT_A);

    // --- Simulate full service restart: brand-new WorkspaceStore instance loading from disk ---
    const storeB = new WorkspaceStore({ filePath: file, mode: "file" });
    const discovered = await storeB.listProjects(ASSISTANT_B);
    expect(discovered).toHaveLength(1);
    const ctx = await storeB.buildProjectContext(discovered[0]!.id, ASSISTANT_B);

    expect(ctx.project.requirements).toEqual(["LCP < 1.5s", "Dark and light parity"]);
    expect(ctx.latestCheckpoint?.label).toBe("Hero markup complete");
    expect(ctx.decisions.length).toBe(1);
    expect(ctx.rules.length).toBe(1);
    expect(ctx.skills.length).toBe(1);
    expect(ctx.mistakes[0]?.preventionFix).toContain("SWR");
    expect(ctx.knowledge.some((k) => k.title.includes("Stale-while-revalidate"))).toBe(true);
    expect(ctx.artifacts[0]?.pathOrUrl).toBe("components/hero.tsx");
    expect(ctx.remainingWork.length).toBe(2);
    // Secret must have been redacted!
    expect(ctx.latestHandoff?.currentState).not.toContain("supersecretvalue1234567890");
    expect(ctx.latestHandoff?.currentState).toContain("[REDACTED]");

    // Assistant B cannot close t1 without passing evidence
    await expect(
      storeB.updateTask(t1.id, { status: "done" }, ASSISTANT_B),
    ).rejects.toMatchObject({ status: 422 });

    // Assistant B records passing evidence and completes t1
    await storeB.addTaskEvidence(t1.id, { summary: "Verified in browser + Lighthouse", commands: ["npm test"], passed: true }, ASSISTANT_B);
    const done = await storeB.updateTask(t1.id, { status: "done" }, ASSISTANT_B);
    expect(done.status).toBe("done");

    const handoffB = await storeB.createHandoff(
      {
        projectId: project.id,
        taskId: t2.id,
        sourceAssistant: ASSISTANT_B.name,
        targetAssistant: null,
        completedActions: ["Verified and closed hero task"],
        currentState: "Ready for caching headers",
        modifiedFiles: [],
        repoRefs: [],
        commitIds: [],
        uncommittedRefs: [],
        commandsExecuted: ["npm test"],
        verificationResults: ["PASS"],
        unresolvedIssues: [],
        knownRisks: [],
        nextSteps: ["Implement Cache-Control headers"],
        requiredPermissions: [],
        knowledgeRefs: [],
        checkpointId: null,
      },
      ASSISTANT_B,
    );
    expect(handoffB.version).toBe(2);
  });

  it("Scenarios 2-4: exclusive claiming, lease expiry reclaim, and stale-worker rejection", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const p = await store.createProject({ name: "Concurrency Lab" });
    const t = await store.createTask({ projectId: p.id, title: "Exclusive task" });

    const c1 = await store.claimTask(t.id, ASSISTANT_A.id, ASSISTANT_A.name, 60_000, ASSISTANT_A);
    await expect(
      store.claimTask(t.id, ASSISTANT_B.id, ASSISTANT_B.name, 60_000, ASSISTANT_B),
    ).rejects.toMatchObject({ status: 409 });

    // Simulate expired lease (minimum production lease clamp is 1000ms)
    const shortClaim = await store.claimTask(t.id, ASSISTANT_A.id, ASSISTANT_A.name, 1000, ASSISTANT_A);
    await new Promise((r) => setTimeout(r, 1050));
    // Reclaim allowed after expiry
    const c2 = await store.claimTask(t.id, ASSISTANT_B.id, ASSISTANT_B.name, 60_000, ASSISTANT_B);
    expect(c2.claim?.assistantId).toBe(ASSISTANT_B.id);

    // Stale worker attempting update with old token is rejected
    await expect(
      store.updateTask(t.id, { status: "done", leaseToken: shortClaim.claim!.leaseToken }, ASSISTANT_A),
    ).rejects.toMatchObject({ status: 409 });
    expect(c1.claim?.leaseToken).not.toBe(c2.claim?.leaseToken);
  });

  it("Scenario 5: offline modification conflict detection", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const p = await store.createProject({ name: "Sync Lab" });
    await store.updateProject(p.id, { objective: "Server edit v2" });
    const result = await store.pushSyncChanges("laptop-1", [
      { entityType: "project", entityId: p.id, baseVersion: 1, payload: { objective: "Offline edit v1" } },
    ]);
    expect(result.accepted).toBe(0);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.remoteVersion).toBe(2);
    // Server value was NOT silently overwritten
    expect((await store.getProject(p.id)).objective).toBe("Server edit v2");
  });

  it("Scenarios 6-7: channel event deduplication and message promotion with provenance", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const p = await store.createProject({ name: "Channel Lab" });
    const m1 = await store.postMessage({ channelId: "general", body: "Fix login rate limit", kind: "blocker", clientEventId: "evt_dedup_1", linkedProjectId: p.id });
    const m2 = await store.postMessage({ channelId: "general", body: "Fix login rate limit", kind: "blocker", clientEventId: "evt_dedup_1", linkedProjectId: p.id });
    expect(m1.deduplicated).toBe(false);
    expect(m2.deduplicated).toBe(true);
    expect(m2.message.id).toBe(m1.message.id);

    const promoted = await store.promoteMessage(m1.message.id, "task", { projectId: p.id });
    expect(promoted.createdType).toBe("task");
    const task = await store.getTask(promoted.createdId);
    expect(task.description).toContain(m1.message.id);
  });

  it("Scenario 8: knowledge correction & supersession preserves history", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const oldItem = await store.createIntelligence({ kind: "lesson", title: "Cache TTL", content: "Use 60s blocking cache." });
    const { prior, current } = await store.supersedeIntelligence(oldItem.id, { content: "Use SWR with disk cache." });
    expect(prior.verification).toBe("superseded");
    expect(prior.supersededById).toBe(current.id);
    expect(current.supersedesId).toBe(prior.id);
    const active = await store.listIntelligence({ kind: "lesson" });
    expect(active.map((i) => i.id)).toEqual([current.id]);
  });

  it("Scenario 9: cross-project authorization blocks unauthorized assistant", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const p1 = await store.createProject({ name: "Project One" });
    const p2 = await store.createProject({ name: "Project Two" });
    const restricted: Principal = {
      id: "ast_scoped",
      name: "Scoped Bot",
      role: "assistant",
      allowedProjectIds: [p1.id],
      scopes: ["project:read"],
    };
    expect((await store.listProjects(restricted)).map((p) => p.id)).toEqual([p1.id]);
    await expect(store.getProject(p2.id, restricted)).rejects.toThrow(WorkspaceError);
  });

  it("Scenario 10: SHA-256 backup snapshot export & isolated restore + tamper rejection", async () => {
    const store = new WorkspaceStore({ filePath: tempFile(), mode: "file" });
    await store.createProject({ name: "Durable Project" });
    const snap = await store.exportSnapshot();
    expect(WorkspaceStore.verifySnapshot(snap)).toBe(true);

    const isolatedPath = tempFile();
    const restored = await WorkspaceStore.restoreToIsolated(snap, isolatedPath);
    expect((await restored.listProjects()).map((p) => p.name)).toEqual(["Durable Project"]);

    const tampered = structuredClone(snap);
    tampered.data.projects[0]!.name = "TAMPERED";
    expect(WorkspaceStore.verifySnapshot(tampered)).toBe(false);
    await expect(WorkspaceStore.restoreToIsolated(tampered, tempFile())).rejects.toMatchObject({ status: 400 });
  });

  it("Scenario 11: compact gateway search() and execute()", async () => {
    const store = new WorkspaceStore({ filePath: null, mode: "memory" });
    const caps = gatewaySearch("handoff");
    expect(caps.some((c) => c.op === "handoff.create")).toBe(true);
    const created = (await gatewayExecute(store, "project.create", { name: "Gateway Project" }, OWNER_PRINCIPAL)) as { id: string };
    const ctx = (await gatewayExecute(store, "project.context", { projectId: created.id }, OWNER_PRINCIPAL)) as { project: { name: string } };
    expect(ctx.project.name).toBe("Gateway Project");
  });
});
