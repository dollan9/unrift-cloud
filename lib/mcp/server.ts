import { AUTONOMOUS_AGENT_INSTRUCTIONS } from "@/lib/agents/providers";
import { gatewayExecute, gatewaySchema, gatewaySearch } from "@/lib/workspace/gateway";
import type { WorkspaceStore } from "@/lib/workspace/store";
import type { ConnectionRecord, Principal } from "@/lib/workspace/types";
import { WorkspaceError } from "@/lib/workspace/types";

export const SUPPORTED_MCP_VERSIONS = ["2025-03-26", "2024-11-05"] as const;

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "unrift_search",
    description: "Discover available UNRIFT Cloud workspace operations without loading all schemas.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keyword or domain (e.g. 'task', 'handoff', 'channel', 'rule')." },
        category: { type: "string", description: "Optional category filter." },
      },
    },
  },
  {
    name: "unrift_schema",
    description: "Fetch the exact input schema for a specific UNRIFT operation on demand.",
    inputSchema: {
      type: "object",
      required: ["op"],
      properties: { op: { type: "string" } },
    },
  },
  {
    name: "unrift_execute",
    description: "Execute any authorized UNRIFT Cloud workspace operation (enforces connection scopes & project access).",
    inputSchema: {
      type: "object",
      required: ["op"],
      properties: {
        op: { type: "string" },
        args: { type: "object" },
      },
    },
  },
  {
    name: "unrift_discover_project",
    description: "Discover matching projects via natural language, repository URL, local workspace path, or active tasks.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        repoUrl: { type: "string" },
        workspacePath: { type: "string" },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "unrift_bootstrap",
    description: "One-shot project discovery & continuation bundle (requirements, checkpoint, handoff, decisions, rules, skills, mistakes, remaining tasks, freshness).",
    inputSchema: {
      type: "object",
      required: ["projectId"],
      properties: { projectId: { type: "string" } },
    },
  },
  {
    name: "unrift_changes_since",
    description: "Fetch a compact delta of everything changed in a project since a sync sequence cursor or last checkpoint.",
    inputSchema: {
      type: "object",
      required: ["projectId"],
      properties: {
        projectId: { type: "string" },
        sinceSeq: { type: "number" },
      },
    },
  },
  {
    name: "unrift_workspace_search",
    description: "Search across projects, tasks, docs, memories, rules, skills, messages, artifacts, and handoffs.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        projectId: { type: "string" },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "unrift_handoff",
    description: "Record a structured cross-assistant handoff for seamless continuation in future sessions.",
    inputSchema: {
      type: "object",
      required: ["projectId", "currentState"],
      properties: {
        projectId: { type: "string" },
        taskId: { type: "string" },
        currentState: { type: "string" },
        completedActions: { type: "array", items: { type: "string" } },
        nextSteps: { type: "array", items: { type: "string" } },
        modifiedFiles: { type: "array", items: { type: "string" } },
        verificationResults: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "unrift_post_message",
    description: "Post a structured message to a UNRIFT channel (supports clientEventId deduplication).",
    inputSchema: {
      type: "object",
      required: ["channelId", "body"],
      properties: {
        channelId: { type: "string" },
        body: { type: "string" },
        kind: { type: "string" },
        clientEventId: { type: "string" },
      },
    },
  },
  {
    name: "unrift_health",
    description: "Inspect workspace store health, sync cursor, entity counts, and active connection identity.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "unrift_connect_discover",
    description: "Discover connected external apps and their authorized tools on demand (schema-on-demand without bloating context).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language task or keyword (e.g. 'github issues', 'slack message', 'calendar')." },
        appSlug: { type: "string" },
        category: { type: "string" },
        access: { type: "string", enum: ["read", "write", "destructive"] },
        projectId: { type: "string" },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "unrift_connect_execute",
    description: "Execute an authorized external application action via UNRIFT Connect (credentials stay server-side; supports multi-account & idempotency).",
    inputSchema: {
      type: "object",
      required: ["actionId"],
      properties: {
        actionId: { type: "string", description: "Namespaced action ID from unrift_connect_discover, e.g. 'github.issues.list'." },
        args: { type: "object" },
        accountId: { type: "string" },
        projectId: { type: "string" },
        idempotencyKey: { type: "string" },
        confirmDestructive: { type: "boolean" },
      },
    },
  },
  {
    name: "unrift_agent_bootstrap",
    description: "Autonomous Agent AI session bootstrap: returns permanent Agent ID, provider capabilities, assigned tasks, unread messages, pending handoffs, effective rules, and lifecycle instructions.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "unrift_agent_heartbeat",
    description: "Report real autonomous agent heartbeat, current task, execution state, and optional model metadata.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["running", "waiting", "completed", "failed", "suspended"] },
        taskId: { type: "string" },
        projectId: { type: "string" },
        summary: { type: "string" },
        modelName: { type: "string" },
        executionId: { type: "string" },
      },
    },
  },
  {
    name: "unrift_agent_message",
    description: "Send a structured agent-to-agent message, review request, finding, blocker, or handoff notice.",
    inputSchema: {
      type: "object",
      required: ["body"],
      properties: {
        toAgentId: { type: "string" },
        kind: { type: "string", enum: ["message", "collaboration", "review_request", "delegation", "handoff", "blocker", "finding"] },
        subject: { type: "string" },
        body: { type: "string" },
        projectId: { type: "string" },
        taskId: { type: "string" },
      },
    },
  },
];

export async function handleMcpRpc(
  req: JsonRpcRequest,
  store: WorkspaceStore,
  connection: ConnectionRecord,
  principal: Principal,
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const id = req.id ?? null;
  const ok = (result: unknown) => ({
    status: 200,
    body: { jsonrpc: "2.0", id, result },
  });
  const err = (code: number, message: string, data?: unknown) => ({
    status: 200,
    body: { jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } },
  });

  if (req.method === "notifications/initialized") {
    return { status: 202, body: null };
  }

  switch (req.method) {
    case "initialize": {
      const requested = String(req.params?.protocolVersion ?? "");
      const negotiated = (SUPPORTED_MCP_VERSIONS as readonly string[]).includes(requested)
        ? requested
        : SUPPORTED_MCP_VERSIONS[0];
      return ok({
        protocolVersion: negotiated,
        serverInfo: { name: "unrift-cloud-mcp", version: "2.0.0" },
        capabilities: {
          tools: { listChanged: true },
          resources: { listChanged: true, subscribe: false },
          prompts: { listChanged: false },
        },
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: MCP_TOOLS });
    case "tools/call": {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments && typeof req.params.arguments === "object"
        ? req.params.arguments
        : {}) as Record<string, unknown>;
      try {
        let data: unknown;
        if (name === "unrift_search") {
          data = gatewaySearch(String(args.query ?? ""), typeof args.category === "string" ? args.category : undefined);
        } else if (name === "unrift_schema") {
          const found = gatewaySchema(String(args.op ?? ""));
          if (!found) throw new WorkspaceError("NOT_FOUND", `Unknown op: ${args.op}`, 404);
          data = found;
        } else if (name === "unrift_execute") {
          data = await gatewayExecute(store, String(args.op ?? ""), (args.args && typeof args.args === "object" ? args.args : {}) as Record<string, unknown>, principal);
        } else if (name === "unrift_discover_project") {
          data = await gatewayExecute(store, "project.discover", args, principal);
        } else if (name === "unrift_bootstrap") {
          data = await gatewayExecute(store, "project.context", args, principal);
        } else if (name === "unrift_changes_since") {
          data = await gatewayExecute(store, "project.changes_since", args, principal);
        } else if (name === "unrift_workspace_search") {
          data = await gatewayExecute(store, "workspace.search", args, principal);
        } else if (name === "unrift_handoff") {
          data = await gatewayExecute(store, "handoff.create", args, principal);
        } else if (name === "unrift_post_message") {
          data = await gatewayExecute(store, "channel.post", args, principal);
        } else if (name === "unrift_health") {
          data = {
            workspace: await gatewayExecute(store, "diagnostics", {}, principal),
            connection: {
              id: connection.id,
              name: connection.name,
              profile: connection.profile,
              scopes: connection.scopes,
              allowedProjectIds: connection.allowedProjectIds,
            },
          };
        } else if (name === "unrift_connect_discover") {
          data = await gatewayExecute(store, "connect.tools.search", args, principal);
        } else if (name === "unrift_connect_execute") {
          data = await gatewayExecute(store, "connect.tools.execute", args, principal);
        } else if (name === "unrift_agent_bootstrap") {
          data = await gatewayExecute(store, "agent.self", {}, principal);
        } else if (name === "unrift_agent_heartbeat") {
          data = await gatewayExecute(store, "agent.heartbeat", args, principal);
        } else if (name === "unrift_agent_message") {
          data = await gatewayExecute(store, "agent.message.send", args, principal);
        } else {
          return err(-32601, `Unknown tool: ${name}`);
        }
        return ok({
          content: [{ type: "text", text: JSON.stringify(data) }],
          structuredContent: data,
          isError: false,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Tool execution failed";
        return ok({
          content: [{ type: "text", text: JSON.stringify({ error: msg, code: e instanceof WorkspaceError ? e.code : "ERROR" }) }],
          isError: true,
        });
      }
    }
    case "resources/list":
      return ok({
        resources: [
          { uri: "unrift://workspace/overview", name: "Workspace Overview", mimeType: "application/json" },
          { uri: "unrift://projects", name: "Authorized Projects", mimeType: "application/json" },
          { uri: "unrift://rules/effective", name: "Effective Rules", mimeType: "application/json" },
          { uri: "unrift://connection/self", name: "Connection Identity", mimeType: "application/json" },
          { uri: "unrift://connect/apps", name: "UNRIFT Connect Discoverable Apps", mimeType: "application/json" },
          { uri: "unrift://connect/accounts", name: "UNRIFT Connect Authorized External Accounts", mimeType: "application/json" },
          { uri: "unrift://agent/self", name: "Autonomous Agent Identity & Work Queue", mimeType: "application/json" },
          { uri: "unrift://agent/instructions", name: "UNRIFT Autonomous Agent Lifecycle Instructions", mimeType: "text/plain" },
        ],
      });
    case "resources/read": {
      const uri = String(req.params?.uri ?? "");
      try {
        let data: unknown;
        if (uri === "unrift://workspace/overview") data = await gatewayExecute(store, "workspace.overview", {}, principal);
        else if (uri === "unrift://projects") data = await gatewayExecute(store, "project.list", {}, principal);
        else if (uri === "unrift://rules/effective") data = await gatewayExecute(store, "rules.list", {}, principal);
        else if (uri === "unrift://connection/self") data = { id: connection.id, name: connection.name, profile: connection.profile, scopes: connection.scopes };
        else if (uri === "unrift://connect/apps") data = await gatewayExecute(store, "connect.apps.list", {}, principal);
        else if (uri === "unrift://connect/accounts") data = await gatewayExecute(store, "connect.accounts.list", {}, principal);
        else if (uri === "unrift://agent/self") data = await gatewayExecute(store, "agent.self", {}, principal);
        else if (uri === "unrift://agent/instructions") return ok({ contents: [{ uri, mimeType: "text/plain", text: AUTONOMOUS_AGENT_INSTRUCTIONS }] });
        else return err(-32002, `Resource not found: ${uri}`);
        return ok({ contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data) }] });
      } catch (e) {
        return err(-32001, e instanceof Error ? e.message : "Resource read failed");
      }
    }
    case "prompts/list":
      return ok({
        prompts: [
          { name: "unrift_continue_project", description: "Bootstrap and continue a project from its latest checkpoint & handoff", arguments: [{ name: "projectId", required: true }] },
          { name: "unrift_complete_task_and_handoff", description: "Record evidence, save checkpoint, post channel update, and create handoff", arguments: [{ name: "projectId", required: true }, { name: "taskId", required: true }] },
        ],
      });
    case "prompts/get": {
      const name = String(req.params?.name ?? "");
      if (name === "unrift_continue_project") {
        return ok({
          description: "Continue an existing UNRIFT project",
          messages: [{ role: "user", content: { type: "text", text: `Call unrift_bootstrap with projectId="${String(req.params?.arguments ? (req.params.arguments as Record<string, unknown>).projectId ?? "" : "")}". Review requirements, latest checkpoint, handoff, rules, mistakes, and remaining tasks before implementing.` } }],
        });
      }
      if (name === "unrift_complete_task_and_handoff") {
        return ok({
          description: "Close out a task with evidence and handoff",
          messages: [{ role: "user", content: { type: "text", text: "1) Record passing evidence via task.evidence. 2) Update task status. 3) Save checkpoint.create. 4) Record reusable learnings via knowledge.contribute. 5) Create handoff via unrift_handoff." } }],
        });
      }
      return err(-32602, `Unknown prompt: ${name}`);
    }
    default:
      return err(-32601, `Method not found: ${req.method}`);
  }
}
