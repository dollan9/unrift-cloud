import { describe, expect, it } from "vitest";
import { NATIVE_CONNECT_CATALOG } from "@/lib/connect/catalog-native";
import { ConnectStore } from "@/lib/connect/store";

describe("UNRIFT Connect catalog engine", () => {
  it("exposes expanded native actions and local brand logos", () => {
    const github = NATIVE_CONNECT_CATALOG.find((a) => a.slug === "github");
    const gmail = NATIVE_CONNECT_CATALOG.find((a) => a.slug === "gmail");
    const slack = NATIVE_CONNECT_CATALOG.find((a) => a.slug === "slack");

    expect(github?.actions.length).toBeGreaterThanOrEqual(12);
    expect(github?.logoUrl).toBe("/brands/github.svg");
    expect(gmail?.actions.length).toBeGreaterThanOrEqual(6);
    expect(gmail?.logoUrl).toBe("/brands/gmail.svg");
    expect(slack?.actions.length).toBeGreaterThanOrEqual(6);
    expect(slack?.logoUrl).toBe("/brands/slack.svg");
  });

  it("filters, sorts, and computes categoryCounts in memory mode", async () => {
    const store = new ConnectStore(true);
    const all = await store.listCatalog({ limit: 100 });
    expect(all.total).toBeGreaterThanOrEqual(22);
    expect(all.counts.totalActions).toBeGreaterThan(70);
    expect(Object.keys(all.counts.categoryCounts).length).toBeGreaterThan(5);

    const byActions = await store.listCatalog({ sort: "actions", limit: 5 });
    expect(byActions.apps[0]?.actionCount).toBeGreaterThanOrEqual(byActions.apps[4]?.actionCount ?? 0);

    const byName = await store.listCatalog({ sort: "name", limit: 100 });
    for (let i = 1; i < byName.apps.length; i++) {
      expect(byName.apps[i - 1]!.name.localeCompare(byName.apps[i]!.name)).toBeLessThanOrEqual(0);
    }

    const oauthOnly = await store.listCatalog({ authMethod: "oauth2", limit: 100 });
    expect(oauthOnly.apps.every((a) => a.authMethods.includes("oauth2"))).toBe(true);
  });

  it("registers public registry providers with zero API keys required", async () => {
    const store = new ConnectStore(true);
    const providers = await store.listProviders();
    const kinds = new Set(providers.map((p) => p.kind));

    expect(kinds.has("native")).toBe(true);
    expect(kinds.has("remote_mcp")).toBe(true);
    expect(kinds.has("apis_guru")).toBe(true);
    expect(kinds.has("nango_oss")).toBe(true);
    expect(providers.find((p) => p.kind === "apis_guru")?.configured).toBe(true);
    expect(providers.find((p) => p.kind === "nango_oss")?.configured).toBe(true);
  });
});
