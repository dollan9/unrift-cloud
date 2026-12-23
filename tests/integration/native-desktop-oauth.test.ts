import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ConnectionsStore,
  FIRST_PARTY_DESKTOP_CLIENT_ID,
  isFirstPartyLoopbackRedirect,
} from "@/lib/connections/store";
import { WorkspaceStore } from "@/lib/workspace/store";

describe("Native UNRIFT Desktop OAuth PKCE & Device Sync", () => {
  it("validates RFC 8252 loopback redirects strictly", () => {
    expect(isFirstPartyLoopbackRedirect("http://127.0.0.1:41234/oauth/callback")).toBe(true);
    expect(isFirstPartyLoopbackRedirect("http://localhost:50000/oauth/callback")).toBe(true);
    expect(isFirstPartyLoopbackRedirect("http://evil.example.com:41234/oauth/callback")).toBe(false);
    expect(isFirstPartyLoopbackRedirect("https://127.0.0.1:41234/oauth/callback")).toBe(false);
    expect(isFirstPartyLoopbackRedirect("http://127.0.0.1:41234/other")).toBe(false);
    expect(isFirstPartyLoopbackRedirect("http://127.0.0.1:80/oauth/callback")).toBe(false);
    expect(isFirstPartyLoopbackRedirect("http://user:pass@127.0.0.1:41234/oauth/callback")).toBe(false);
    expect(isFirstPartyLoopbackRedirect("http://127.0.0.1:41234/oauth/callback#frag")).toBe(false);
  });

  it("completes PKCE S256 exchange, rejects bad verifier and replay, deduplicates devices, and revokes cleanly", async () => {
    const store = new ConnectionsStore({ filePath: null, mode: "memory" });
    const client = await store.getOAuthClient(FIRST_PARTY_DESKTOP_CLIENT_ID);
    expect(client?.clientName).toBe("UNRIFT Desktop");

    const redirectUri = "http://127.0.0.1:49152/oauth/callback";
    expect(store.isAllowedRedirectUri(client!, redirectUri)).toBe(true);

    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");

    const created = await store.createConnection({
      name: "Dollan Linux Workstation",
      category: "desktop",
      hostId: FIRST_PARTY_DESKTOP_CLIENT_ID,
      method: "oauth",
      profile: "full_workspace",
    });
    expect(created.connection.hostLabel).toBe("UNRIFT Desktop");

    const code = await store.createOAuthCode({
      clientId: FIRST_PARTY_DESKTOP_CLIENT_ID,
      connectionId: created.connection.id,
      redirectUri,
      codeChallenge: challenge,
      scopes: created.connection.scopes,
    });

    // Wrong verifier must fail
    await expect(
      store.exchangeOAuthCode({
        code,
        clientId: FIRST_PARTY_DESKTOP_CLIENT_ID,
        redirectUri,
        codeVerifier: "wrong-verifier-value-0123456789abcdef",
      }),
    ).rejects.toThrow(/PKCE/i);

    // Valid exchange succeeds
    const issued = await store.exchangeOAuthCode({
      code,
      clientId: FIRST_PARTY_DESKTOP_CLIENT_ID,
      redirectUri,
      codeVerifier: verifier,
    });
    expect(issued.accessToken.startsWith("uc_")).toBe(true);
    expect(issued.refreshToken.startsWith("ucr_")).toBe(true);

    // Replay must fail
    await expect(
      store.exchangeOAuthCode({
        code,
        clientId: FIRST_PARTY_DESKTOP_CLIENT_ID,
        redirectUri,
        codeVerifier: verifier,
      }),
    ).rejects.toThrow(/invalid or expired/i);

    // Register device twice with same installationId -> no duplicate!
    const dev1 = await store.registerDesktopDevice({
      connectionId: issued.connection.id,
      installationId: "inst_abc123",
      accountName: "Dollan",
      accountEmail: "jn.fingal@gmail.com",
      name: "Workstation",
      platform: "linux",
      appVersion: "1.0.3",
    });
    const dev2 = await store.registerDesktopDevice({
      connectionId: issued.connection.id,
      installationId: "inst_abc123",
      accountName: "Dollan",
      accountEmail: "jn.fingal@gmail.com",
      name: "Workstation Renamed",
      platform: "linux",
      appVersion: "1.0.3",
    });
    expect(dev2.id).toBe(dev1.id);
    const list = await store.listDesktopDevices();
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe("Workstation Renamed");

    // Token authenticates and refresh rotates cleanly
    const auth = await store.authenticateToken(issued.accessToken);
    expect(auth.connection.id).toBe(issued.connection.id);
    const refreshed = await store.refreshWithToken(issued.refreshToken);
    expect(refreshed.accessToken).not.toBe(issued.accessToken);

    // Sync round-trip via WorkspaceStore
    const ws = new WorkspaceStore({ filePath: null, mode: "memory" });
    const synced = await ws.pushSyncChanges(
      dev1.id,
      [
        {
          entityType: "project",
          entityId: "prj_desktop_1",
          baseVersion: 0,
          payload: { id: "prj_desktop_1", name: "Synced Desktop Project" },
        },
      ],
      auth.principal,
    );
    expect(synced.accepted).toBeGreaterThanOrEqual(0);
    const pulled = await ws.getSyncState(0);
    expect(pulled.currentSeq).toBe(synced.currentSeq);

    // Revoking device immediately kills access & refresh tokens
    await store.revokeDesktopDevice(dev1.id);
    await expect(store.authenticateToken(refreshed.accessToken)).rejects.toThrow();
    await expect(store.refreshWithToken(refreshed.refreshToken)).rejects.toThrow();
  });
});
