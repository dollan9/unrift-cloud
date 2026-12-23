import { ConnectMarketplaceClient } from "@/components/connect/ConnectMarketplaceClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getConnectStore } from "@/lib/connect/store";
import { getWorkspaceStore } from "@/lib/workspace";
import { GATEWAY_CAPABILITIES } from "@/lib/workspace/gateway";
import { OWNER_PRINCIPAL } from "@/lib/workspace/security";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  const connect = getConnectStore();
  const ws = getWorkspaceStore();

  const [catalogRes, accounts, providers, policy, customConnectors, bindings, projects] =
    await Promise.all([
      connect.listCatalog({ limit: 120 }),
      connect.listAccounts(),
      connect.listProviders(),
      connect.getPolicy(),
      connect.listCustomConnectors(),
      connect.listProjectBindings(),
      ws.listProjects(OWNER_PRINCIPAL, false),
    ]);

  return (
    <>
      <PageHeader
        title="UNRIFT Connect"
        subtitle="Connect external applications once and share permitted tools across every authorized AI assistant — zero repeated keys, AES-256-GCM credential custody, and schema-on-demand MCP execution."
      />
      <div className="page-body">
        <ConnectMarketplaceClient
          initialCatalog={catalogRes.apps}
          initialCounts={catalogRes.counts}
          initialAccounts={accounts}
          initialProviders={providers}
          initialPolicy={policy}
          initialCustom={customConnectors}
          initialBindings={bindings}
          projects={projects.map((p) => ({ id: p.id, name: p.name }))}
          capabilities={GATEWAY_CAPABILITIES}
        />
      </div>
    </>
  );
}
