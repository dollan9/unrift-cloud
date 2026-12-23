import { NextResponse } from "next/server";
import { resolveBaseUrl } from "@/lib/connections/auth";
import { GATEWAY_CAPABILITIES } from "@/lib/workspace/gateway";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const baseUrl = resolveBaseUrl(request);
  return NextResponse.json({
    openapi: "3.1.0",
    info: {
      title: "UNRIFT Cloud Universal AI Connections Gateway",
      version: "2.0.0",
      description:
        "Programmatic REST & Streamable HTTP MCP gateway giving authorized AI assistants full workspace parity without browser cookies.",
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", description: "Connection token (uc_...)" },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      "/api/gateway/search": {
        get: {
          operationId: "searchCapabilities",
          summary: "Discover available operations or retrieve schema on demand",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "category", in: "query", schema: { type: "string" } },
            { name: "op", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Matching capabilities" } },
        },
      },
      "/api/gateway/execute": {
        post: {
          operationId: "executeOperation",
          summary: `Execute any of ${GATEWAY_CAPABILITIES.length} authorized workspace operations`,
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["op"],
                  properties: {
                    op: { type: "string", enum: GATEWAY_CAPABILITIES.map((c) => c.op) },
                    args: { type: "object" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Operation result" }, "401": { description: "Unauthorized" }, "403": { description: "Forbidden" } },
        },
      },
      "/api/mcp": {
        post: {
          operationId: "mcpJsonRpc",
          summary: "Streamable HTTP MCP JSON-RPC 2.0 endpoint (2025-03-26 / 2024-11-05)",
          responses: { "200": { description: "JSON-RPC response" } },
        },
      },
    },
  });
}
