import { headers } from "next/headers";
import { ConnectionsClient } from "@/components/workspace/ConnectionsClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getConnectionsStore } from "@/lib/connections/store";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function ConnectionsPage() {
  const hdrs = await headers();
  const host = hdrs.get("x-forwarded-host") || hdrs.get("host") || "unrift-cloud.vercel.app";
  const proto = /^(localhost|127\.0\.0\.1)/.test(host) ? "http" : hdrs.get("x-forwarded-proto") || "https";
  const baseUrl = process.env.UNRIFT_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || `${proto}://${host}`;

  const [connections, projects] = await Promise.all([
    getConnectionsStore().listConnections(),
    getWorkspaceStore().listProjects(),
  ]);

  return (
    <>
      <PageHeader
        title="Connections"
        subtitle="Universal AI Connections Gateway — persistent identities, OAuth 2.1 PKCE, Remote MCP, and Full Workspace Access."
      />
      <div className="page-body">
        <ConnectionsClient initialConnections={connections} projects={projects} baseUrl={baseUrl} />
      </div>
    </>
  );
}
