import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, beforeEach, vi } from "vitest";
import { ConnectionsStore, resetConnectionsStoreForTests } from "@/lib/connections/store";
import { WorkspaceStore } from "@/lib/workspace/store";
import { resetWorkspaceStoreForTests } from "@/lib/workspace";
import { OWNER_PRINCIPAL } from "@/lib/workspace/security";
import { resolvePrincipal } from "@/lib/workspace/http";
import { POST as issueAgentKey } from "@/app/api/agents/route";
import { GET as agentProfile } from "@/app/api/agents/[id]/route";
import { POST as gateway } from "@/app/api/gateway/execute/route";
import { connectorSetupPrompt } from "@/lib/agents/connector-setup";
import { POST as register } from "@/app/api/oauth/register/route";
import { POST as authorize } from "@/app/api/oauth/authorize/route";
import { POST as createConnection } from "@/app/api/workspace/connections/route";
import { POST as token } from "@/app/api/oauth/token/route";
import { GET as mcpGet, POST as mcpPost } from "@/app/api/mcp/route";
import { GET as protectedResource } from "@/app/.well-known/oauth-protected-resource/route";
import { UNRIFT_PLUGIN_INSTALLS } from "@/lib/connections/plugin-catalog";
import { FULL_WORKSPACE_SCOPES } from "@/lib/connections/permissions";

vi.mock("@/lib/workspace/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace/http")>()),
  resolvePrincipal: vi.fn(),
}));

const base = "https://unrift-cloud.vercel.app";
function post(path:string, data:unknown, accessToken?:string) {
  return new Request(base+path, {method:"POST", headers:{host:"unrift-cloud.vercel.app", origin:base, "Content-Type":"application/json", ...(accessToken ? {Authorization:"Bearer "+accessToken} : {})}, body:JSON.stringify(data)});
}
function get(path:string, accessToken?:string) {
  return new Request(base+path, {headers:{host:"unrift-cloud.vercel.app",Accept:"text/event-stream",...(accessToken ? {Authorization:"Bearer "+accessToken} : {})}});
}

describe("Native plugin sign-in, discovery and permission enforcement", () => {
  let store: ConnectionsStore;
  beforeEach(() => {
    store = new ConnectionsStore({filePath:null,mode:"memory"});
    resetConnectionsStoreForTests(store);
    resetWorkspaceStoreForTests(new WorkspaceStore({filePath:null,mode:"memory"}));
    vi.mocked(resolvePrincipal).mockResolvedValue(OWNER_PRINCIPAL);
  });
  it("uses a single protected MCP endpoint and credential-free installable packages", () => {
    for(const entry of Object.values(UNRIFT_PLUGIN_INSTALLS)) {
      expect(readFileSync("public/install/"+entry.archive).subarray(0,4).toString("hex")).toBe("504b0304");
    }
    const manifest=JSON.parse(readFileSync("plugins/unrift/mcp.json","utf8"));
    expect(manifest.mcpServers.unrift.url).toBe(base+"/api/mcp");
    expect(manifest.mcpServers.unrift.extensions["com.openai"].auth.client.mode).toBe("dcr");
    expect(manifest.mcpServers.unrift.headers).toBeUndefined();
    const agent = JSON.parse(readFileSync("plugins/unrift-agent/mcp.json", "utf8"));
    expect(agent.mcpServers.unrift.extensions["com.openai"].auth).toEqual({type:"api_key",headerScheme:"bearer"});
    expect(agent.mcpServers.unrift.headers).toBeUndefined();
  });
  it("issues a Muse key only with owner authorization and verifies a real identity call", async () => {
    const body = {name:"Muse fixture",platformId:"muse",permissionProfile:"full_workspace"};
    vi.mocked(resolvePrincipal).mockResolvedValue({id:"agent",name:"Agent",role:"assistant",allowedProjectIds:null,scopes:FULL_WORKSPACE_SCOPES});
    expect((await issueAgentKey(post("/api/agents",body))).status).toBe(403);
    vi.mocked(resolvePrincipal).mockResolvedValue(OWNER_PRINCIPAL);
    const response=await issueAgentKey(post("/api/agents",body));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const grant=await response.json();
    const prompt=connectorSetupPrompt("muse",base,grant.agent.id);
    expect(prompt).not.toContain(grant.accessToken);
    expect(prompt).not.toContain(grant.refreshToken);
    expect(grant.agent.scopes).toEqual(FULL_WORKSPACE_SCOPES);
    const params={params:Promise.resolve({id:grant.agent.id})};
    const check=()=>agentProfile(get("/api/agents/"+grant.agent.id+"?view=connection"),params);
    expect((await (await check()).json()).connection.status).toBe("authorized");
    const identity=await gateway(post("/api/gateway/execute",{op:"agent.self",args:{}},grant.accessToken));
    expect(identity.status).toBe(200);
    expect((await identity.json()).result.identity.id).toBe(grant.agent.id);
    const verified=await (await check()).json();
    expect(verified.connection.status).toBe("connected");
    expect(verified.agent.connectionState).toBe("idle");
    expect(verified.connection.lastOp).toBe("agent.self");
    expect(JSON.stringify(verified)).not.toContain(grant.accessToken);
    expect(JSON.stringify(verified)).not.toContain(grant.refreshToken);
    vi.mocked(resolvePrincipal).mockResolvedValue({id:"other",name:"Other",role:"assistant",allowedProjectIds:null,scopes:FULL_WORKSPACE_SCOPES});
    expect((await check()).status).toBe(403);
  });
  it("negotiates plugin OAuth DCR → owner consent → PKCE token → real MCP tools → refresh", async () => {
    const unauth = await mcpGet(get("/api/mcp"));
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("www-authenticate")).toContain("oauth-protected-resource");
    const resource = await protectedResource(get("/.well-known/oauth-protected-resource"));
    expect((await resource.json()).scopes_supported).toEqual(FULL_WORKSPACE_SCOPES);
    const redirect = "https://antigravity.google/oauth-callback";
    const reg = await register(post("/api/oauth/register", {client_name:"Google Antigravity",redirect_uris:[redirect]}));
    expect(reg.status).toBe(201);
    const client = await reg.json();
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const body = {client_id:client.client_id,redirect_uri:redirect,code_challenge:challenge,state:"plugin-test-state",profile:"full_workspace"};
    // Agent cookies must never be able to issue a fresh owner-authorized grant.
    vi.mocked(resolvePrincipal).mockResolvedValue({id:"agent",name:"Agent",role:"assistant",allowedProjectIds:null,scopes:FULL_WORKSPACE_SCOPES});
    expect((await authorize(post("/api/oauth/authorize",body))).status).toBe(403);
    expect((await createConnection(post("/api/workspace/connections",{name:"Unauthorized connection",profile:"full_workspace"}))).status).toBe(403);
    expect(await store.listConnections()).toEqual([]);
    vi.mocked(resolvePrincipal).mockResolvedValue(OWNER_PRINCIPAL);
    const consent = await authorize(post("/api/oauth/authorize",body));
    expect(consent.status).toBe(200);
    const callback = new URL((await consent.json()).redirectTo);
    expect(callback.origin).toBe("https://antigravity.google");
    expect(callback.searchParams.get("state")).toBe(body.state);
    const issued = await token(post("/api/oauth/token",{grant_type:"authorization_code",code:callback.searchParams.get("code"),client_id:client.client_id,redirect_uri:redirect,code_verifier:verifier}));
    expect(issued.status).toBe(200);
    const grant = await issued.json();
    expect(grant.scope.split(" ")).toEqual(FULL_WORKSPACE_SCOPES);
    const [connection] = await store.listConnections();
    expect(connection.hostId).toBe("antigravity");
    expect(connection.category).toBe("desktop");
    expect((await mcpGet(get("/api/mcp",grant.access_token))).status).toBe(405);
    const init = await mcpPost(post("/api/mcp",{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-03-26"}},grant.access_token));
    expect(init.status).toBe(200);
    const tools = await mcpPost(post("/api/mcp",{jsonrpc:"2.0",id:2,method:"tools/list"},grant.access_token));
    expect((await tools.json()).result.tools.map((t:{name:string})=>t.name)).toContain("unrift_execute");
    const refreshed = await token(post("/api/oauth/token",{grant_type:"refresh_token",refresh_token:grant.refresh_token}));
    expect(refreshed.status).toBe(200);
    expect((await refreshed.json()).access_token).not.toBe(grant.access_token);
    expect((await mcpGet(get("/api/mcp",grant.access_token))).status).toBe(401);
  });
});
