import { describe, expect, it, beforeEach } from "vitest";
import { AI_HOST_REGISTRY, computeHonestDeploymentStatus, resolveHostTargets, selectDeliveryMethod } from "@/lib/library/hosts";
import { deriveShortSummary, isCreatedOrigin, parseSkillFrontMatter, sanitizePackageRef, sanitizeSourceUrl } from "@/lib/library/metadata";
import { createPlugin, deletePlugin, getEnrichedSkill, listEnrichedSkills, listPlugins, syncHostLibrary, updatePlugin, updateSkillOverride } from "@/lib/library/store";

import { getWorkspaceStore } from "@/lib/workspace";

describe("UNRIFT Skills & Plugins Library", () => {
  beforeEach(() => {
    process.env.UNRIFT_ADAPTER = "mock";
  });

  it("derives concise plain-text summary without losing raw Markdown", () => {
    const raw = `---
name: rust-engineering
description: "Write idiomatic, panic-free Rust with clear error boundaries and clean ownership."
---

# Rust Engineering
Use \`Result<T, E>\` and **never** call \`unwrap()\` in production paths.
\`\`\`rust
fn main() -> Result<(), Box<dyn std::error::Error>> { Ok(()) }
\`\`\``;
    const fm = parseSkillFrontMatter(raw);
    expect(fm.title).toBe("rust-engineering");
    expect(deriveShortSummary(raw)).toBe("Write idiomatic, panic-free Rust with clear error boundaries and clean ownership.");
  });

  it("rejects unsafe source URLs and path traversal package references", () => {
    expect(sanitizeSourceUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeSourceUrl("https://github.com/org/../secret")).toBeNull();
    expect(sanitizeSourceUrl("https://github.com/dollan9/unrift-cloud")).toBe("https://github.com/dollan9/unrift-cloud");
    expect(sanitizePackageRef("../etc/passwd")).toBeNull();
    expect(sanitizePackageRef("/absolute/path")).toBeNull();
    expect(sanitizePackageRef("plugins/unrift")).toBe("plugins/unrift");
  });

  it("classifies provenance accurately for Created vs Imported views", () => {
    expect(isCreatedOrigin("manual")).toBe(true);
    expect(isCreatedOrigin("ai_created")).toBe(true);
    expect(isCreatedOrigin("modified_third_party")).toBe(true);
    expect(isCreatedOrigin("imported")).toBe(false);
    expect(isCreatedOrigin("third_party")).toBe(false);
    expect(isCreatedOrigin("unrift_official")).toBe(false);
  });

  it("resolves host targets and reports honest delivery/installation status", () => {
    expect(AI_HOST_REGISTRY.length).toBeGreaterThanOrEqual(12);
    const allCoding = resolveHostTargets({ scope: "all_coding_ais", assignedHosts: [] });
    expect(allCoding.some((h) => h.id === "cursor")).toBe(true);
    expect(allCoding.some((h) => h.id === "claude-code")).toBe(true);
    expect(allCoding.some((h) => h.id === "antigravity")).toBe(true);

    const cline = allCoding.find((h) => h.id === "cline")!;
    expect(selectDeliveryMethod(cline, "skill")).toBe("instruction_file");
    expect(
      computeHonestDeploymentStatus({
        enabled: true,
        kind: "skill",
        host: cline,
        isConnectedHost: true,
      }),
    ).toBe("available_remote");
  });

  it("excludes archived skills from active catalogue, direct export details, and mutation", async () => {
    const store = getWorkspaceStore();
    const archived = await store.createIntelligence({
      kind: "skill", title: "Archived test skill", content: "archived fixture",
      scope: "global", verification: "superseded",
    });
    const active = await store.createIntelligence({
      kind: "skill", title: "Active test skill", content: "active fixture",
      scope: "global", verification: "unverified",
    });
    expect((await listEnrichedSkills()).some((s) => s.id === archived.id)).toBe(false);
    expect((await listEnrichedSkills({ includeSuperseded: true })).some((s) => s.id === archived.id)).toBe(true);
    expect(await getEnrichedSkill(archived.id)).toBeNull();
    expect(await updateSkillOverride(archived.id, { enabled: true })).toBeNull();
    expect(await getEnrichedSkill(active.id)).not.toBeNull();
    expect((await listEnrichedSkills()).some((s) => s.id === archived.id)).toBe(false);
  });

  it("persists custom plugins, filters Created Plugins, syncs hosts, and removes cleanly", async () => {
    const created = await createPlugin({
      name: "Test Custom Tool",
      shortDescription: "Custom test integration.",
      origin: "ai_created",
      pluginType: "mcp",
      runtimeMode: "local",
      supportedHosts: ["cursor", "claude-code"],
    });

    const all = await listPlugins();
    const onlyCreated = await listPlugins({ createdOnly: true });
    expect(all.some((p) => p.id === created.id)).toBe(true);
    expect(onlyCreated.some((p) => p.id === created.id)).toBe(true);
    expect(onlyCreated.every((p) => p.isCreated)).toBe(true);

    const disabled = await updatePlugin(created.id, { enabled: false });
    expect(disabled?.enabled).toBe(false);
    expect(disabled?.lifecycleState).toBe("disabled");

    const syncRes = await syncHostLibrary("cursor");
    expect(syncRes.hostId).toBe("cursor");
    expect(syncRes.pluginsSynced).toBeGreaterThan(0);

    const deleted = await deletePlugin(created.id);
    expect(deleted).toBe(true);
  });
});
