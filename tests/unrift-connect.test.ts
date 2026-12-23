import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptCredentials, encryptCredentials } from "@/lib/connect/crypto";
import {
  connectDiscoverTools,
  connectExecuteAction,
  connectGetToolSchema,
  connectVerifyAccount,
} from "@/lib/connect/gateway";
import { parseOpenApiSpecToActions } from "@/lib/connect/providers/custom-http";
import { assertSafeExternalUrl } from "@/lib/connect/ssrf";
import { resetConnectStoreForTests } from "@/lib/connect/store";
import { OWNER_PRINCIPAL } from "@/lib/workspace/security";
import type { Principal } from "@/lib/workspace/types";

let server: Server;
let baseUrl = "";
let restCallCount = 0;
let lastAuthHeader = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      lastAuthHeader = String(req.headers.authorization ?? "");

      // Live Streamable HTTP Remote MCP mock server
      if (req.url === "/mcp" && req.method === "POST") {
        const rpc = JSON.parse(raw) as { id: string; method: string; params?: Record<string, unknown> };
        res.writeHead(200, { "Content-Type": "application/json" });
        if (rpc.method === "initialize") {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } }));
          return;
        }
        if (rpc.method === "tools/list") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                tools: [
                  {
                    name: "issues_list",
                    description: "List issues from remote MCP",
                    inputSchema: { type: "object", properties: { repo: { type: "string" } } },
                  },
                  {
                    name: "issue_delete",
                    description: "Permanently delete an issue",
                    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
                  },
                ],
              },
            }),
          );
          return;
        }
        if (rpc.method === "tools/call") {
          const toolName = String(rpc.params?.name ?? "");
          const args = rpc.params?.arguments ?? {};
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [{ type: "text", text: JSON.stringify({ toolName, args, ok: true }) }],
              },
            }),
          );
          return;
        }
      }

      // Live REST API server for OpenAPI & idempotency tests
      if (req.url?.startsWith("/items")) {
        restCallCount += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            method: req.method,
            url: req.url,
            callCount: restCallCount,
            body: raw ? JSON.parse(raw) : null,
            // Deliberately include a fake token to verify output sanitization redacts it
            access_token: "ghp_secretShouldBeRedacted1234567890",
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end("not found");
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("UNRIFT Connect — Security, Custody, Providers & Cross-Assistant E2E", () => {
  it("encrypts credentials with AES-256-GCM and rejects tampered AAD or ciphertext", () => {
    const env = encryptCredentials({ apiKey: "sk-live-secret-123" }, "ws_default:account:cac_1:github");
    expect(env.startsWith("v1:")).toBe(true);
    expect(env).not.toContain("sk-live-secret-123");

    const dec = decryptCredentials<{ apiKey: string }>(env, "ws_default:account:cac_1:github");
    expect(dec.apiKey).toBe("sk-live-secret-123");

    expect(() => decryptCredentials(env, "ws_other:account:cac_1:github")).toThrow();
    expect(() => decryptCredentials(env.slice(0, -4) + "AAAA", "ws_default:account:cac_1:github")).toThrow();
  });

  it("blocks SSRF targets (cloud metadata, RFC1918, loopback, non-HTTPS, credentials-in-URL)", () => {
    const blocked = [
      "http://169.254.169.254/latest/meta-data/",
      "https://169.254.169.254/latest/meta-data/",
      "https://127.0.0.1:8080/admin",
      "https://localhost/secret",
      "https://10.0.0.5/internal",
      "https://192.168.1.1/router",
      "https://172.16.0.10/private",
      "https://[::1]/loopback",
      "http://api.github.com/user",
      "https://user:pass@api.github.com/user",
    ];
    for (const url of blocked) {
      expect(() => assertSafeExternalUrl(url)).toThrow();
    }
    expect(assertSafeExternalUrl("https://api.github.com/user").hostname).toBe("api.github.com");
  });

  it("never claims a live connection when only credentials are saved or no read probe exists", async () => {
    const store = resetConnectStoreForTests(true);
    const account = await store.createOrConnectAccount({
      appSlug: "fixture-no-probe",
      appName: "Fixture without read probe",
      providerKind: "custom_http",
      label: "Unverified fixture",
      authMethod: "bearer",
      secrets: { accessToken: "fixture-token" },
      status: "authorization_required",
    });
    const check = await connectVerifyAccount(store, OWNER_PRINCIPAL, account.id, true);
    expect(check.ok).toBe(false);
    expect(check.status).toBe("authorization_required");
    expect((await store.getAccountInternal(account.id))?.lastVerifiedAt).toBeNull();
    await store.recordAccountUsage(account.id, true);
    expect((await store.getAccountInternal(account.id))?.status).toBe("connected");
    expect((await store.getAccountInternal(account.id))?.lastVerifiedAt).toBeTruthy();
    await store.revokeAccount(account.id);
    // A racing successful response cannot revive a revoked account.
    await store.recordAccountUsage(account.id, true);
    expect((await store.getAccountInternal(account.id))?.status).toBe("revoked");
  });

  it("parses OpenAPI 3.x spec into typed actions and enforces idempotency & output redaction", async () => {
    const store = resetConnectStoreForTests(true);
    const spec = {
      openapi: "3.0.3",
      info: { title: "Acme Tasks", version: "2.0.0" },
      servers: [{ url: baseUrl }],
      paths: {
        "/items": {
          get: { operationId: "listItems", summary: "List items", parameters: [{ name: "q", in: "query", schema: { type: "string" } }] },
          post: {
            operationId: "createItem",
            summary: "Create item",
            requestBody: {
              content: { "application/json": { schema: { type: "object", required: ["title"], properties: { title: { type: "string" } } } } },
            },
          },
        },
      },
    };
    const parsed = parseOpenApiSpecToActions("acme", spec);
    expect(parsed.actions.length).toBe(2);

    await store.createCustomConnector({
      name: "Acme Tasks",
      slug: "acme",
      kind: "openapi",
      endpointUrl: baseUrl,
      openapiSpec: spec,
      allowLocalhostForTests: true,
    });

    const acct = await store.createOrConnectAccount({
      appSlug: "acme",
      appName: "Acme Tasks",
      providerKind: "custom_http",
      label: "Acme Prod",
      authMethod: "bearer",
      secrets: { accessToken: "acme-super-secret-token", endpointUrl: baseUrl },
    });
    expect(acct.hasCredentials).toBe(true);
    expect(JSON.stringify(acct)).not.toContain("acme-super-secret-token");

    restCallCount = 0;
    const first = await connectExecuteAction(store, OWNER_PRINCIPAL, {
      actionId: "acme.createItem",
      args: { title: "Ship UNRIFT Connect" },
      idempotencyKey: "idem_ship_1",
      allowLocalhostForTests: true,
    });
    expect(first.ok).toBe(true);
    expect(first.idempotentReplay).toBe(false);
    expect(first.untrustedExternalContent).toBe(true);
    expect(lastAuthHeader).toBe("Bearer acme-super-secret-token");
    expect((first.data as Record<string, unknown>).access_token).toBe("[REDACTED]");
    expect(restCallCount).toBe(1);

    // Replay with same idempotencyKey MUST NOT call external server again
    const replay = await connectExecuteAction(store, OWNER_PRINCIPAL, {
      actionId: "acme.createItem",
      args: { title: "Ship UNRIFT Connect" },
      idempotencyKey: "idem_ship_1",
      allowLocalhostForTests: true,
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(restCallCount).toBe(1);
  });

  it("runs mandatory 3-assistant cross-assistant continuity over live Remote MCP + destructive gate + revocation", async () => {
    const store = resetConnectStoreForTests(true);

    // 1. Register a live Streamable HTTP Remote MCP server -> auto-discovers tools!
    const custom = await store.createCustomConnector({
      name: "Tracker MCP",
      slug: "tracker-mcp",
      kind: "remote_mcp",
      endpointUrl: `${baseUrl}/mcp`,
      bearerToken: "mcp-secret-xyz",
      allowLocalhostForTests: true,
    });
    expect(custom.lastTestOk).toBe(true);
    expect(custom.actions.map((a) => a.name)).toEqual(["issues_list", "issue_delete"]);

    // 2. Owner connects Tracker MCP ONCE (autoShareWithAssistants = true)
    const account = await store.createOrConnectAccount({
      appSlug: "tracker-mcp",
      appName: "Tracker MCP",
      providerKind: "remote_mcp",
      label: "Team Tracker",
      authMethod: "bearer",
      secrets: { accessToken: "mcp-secret-xyz", endpointUrl: `${baseUrl}/mcp` },
    });

    const verified = await connectVerifyAccount(store, OWNER_PRINCIPAL, account.id, true);
    expect(verified.ok).toBe(true);

    // 3. Assistant A (Codex) discovers and executes without ever seeing mcp-secret-xyz
    const assistantA: Principal = {
      id: "ast_codex",
      name: "Codex",
      role: "assistant",
      allowedProjectIds: null,
      scopes: ["integrations:read", "integrations:execute"],
    };
    const discA = await connectDiscoverTools(store, assistantA, { query: "issues" });
    expect(discA.tools.some((t) => t.id === "tracker-mcp.issues_list")).toBe(true);
    const schemaA = await connectGetToolSchema(store, assistantA, "tracker-mcp.issues_list");
    expect(schemaA.accounts[0]?.id).toBe(account.id);

    const execA = await connectExecuteAction(store, assistantA, {
      actionId: "tracker-mcp.issues_list",
      args: { repo: "dollan9/unrift" },
      allowLocalhostForTests: true,
    });
    expect(execA.ok).toBe(true);

    // 4. Assistant B (Claude Code, completely separate session/identity) automatically inherits access!
    const assistantB: Principal = {
      id: "ast_claude",
      name: "Claude Code",
      role: "assistant",
      allowedProjectIds: null,
      scopes: ["integrations:read", "integrations:execute"],
    };
    const execB = await connectExecuteAction(store, assistantB, {
      actionId: "tracker-mcp.issues_list",
      args: { repo: "dollan9/unrift-cloud" },
      allowLocalhostForTests: true,
    });
    expect(execB.ok).toBe(true);
    expect(execB.accountId).toBe(account.id);

    // 5. Destructive action blocked without explicit confirmDestructive
    await expect(
      connectExecuteAction(store, assistantB, {
        actionId: "tracker-mcp.issue_delete",
        args: { id: "ISS-9" },
        allowLocalhostForTests: true,
      }),
    ).rejects.toThrow(/requires explicit confirmation/i);

    // 6. Assistant C (read-only scope) cannot execute destructive actions even with confirmDestructive
    const assistantC: Principal = {
      id: "ast_readonly",
      name: "ReadOnly Agent",
      role: "assistant",
      allowedProjectIds: null,
      scopes: ["integrations:read"],
    };
    await expect(
      connectExecuteAction(store, assistantC, {
        actionId: "tracker-mcp.issue_delete",
        args: { id: "ISS-9" },
        confirmDestructive: true,
        allowLocalhostForTests: true,
      }),
    ).rejects.toThrow(/Missing required scope: integrations:execute/i);

    // 7. Owner revokes account -> ALL assistants immediately rejected!
    await store.revokeAccount(account.id);
    await expect(
      connectExecuteAction(store, assistantA, {
        actionId: "tracker-mcp.issues_list",
        accountId: account.id,
        allowLocalhostForTests: true,
      }),
    ).rejects.toThrow(/revoked/i);
    await expect(
      connectExecuteAction(store, assistantB, {
        actionId: "tracker-mcp.issues_list",
        allowLocalhostForTests: true,
      }),
    ).rejects.toThrow(/No authorized connected account/i);
  });

  it("verifies HMAC-SHA256 incoming webhooks and deduplicates repeat delivery IDs", async () => {
    const store = resetConnectStoreForTests(true);
    const secret = "whsec_test_secret_123";
    const body = JSON.stringify({ action: "opened", title: "New bug" });
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

    await expect(
      store.ingestWebhook({
        connectorSlug: "github",
        deliveryId: "del_1",
        eventType: "issues",
        rawBody: body,
        signatureHeader: "sha256=deadbeef",
        webhookSecret: secret,
        payloadSummary: { action: "opened" },
      }),
    ).rejects.toThrow(/signature verification failed/i);

    const first = await store.ingestWebhook({
      connectorSlug: "github",
      deliveryId: "del_1",
      eventType: "issues",
      rawBody: body,
      signatureHeader: sig,
      webhookSecret: secret,
      payloadSummary: { action: "opened" },
    });
    expect(first.deduplicated).toBe(false);
    expect(first.event.verified).toBe(true);

    const dup = await store.ingestWebhook({
      connectorSlug: "github",
      deliveryId: "del_1",
      eventType: "issues",
      rawBody: body,
      signatureHeader: sig,
      webhookSecret: secret,
      payloadSummary: { action: "opened" },
    });
    expect(dup.deduplicated).toBe(true);
  });
});
