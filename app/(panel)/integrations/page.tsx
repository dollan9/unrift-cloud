import { ConnectMarketplaceClient } from "@/components/connect/ConnectMarketplaceClient";
import { getConnectStore } from "@/lib/connect/store";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  const connect = getConnectStore();
  const workspace = getWorkspaceStore();

  const [catalog, accounts, providers, policy, customConnectors, bindings, projects] =
    await Promise.all([
      connect.listCatalog({ limit: 48, offset: 0, sort: "recommended" }),
      connect.listAccounts(),
      connect.listProviders(),
      connect.getPolicy(),
      connect.listCustomConnectors(),
      connect.listProjectBindings(),
      workspace.listProjects(),
    ]);

  return (
    <ConnectMarketplaceClient
      initialCatalog={catalog.apps}
      initialTotal={catalog.total}
      initialCounts={catalog.counts}
      initialAccounts={accounts}
      initialProviders={providers}
      initialPolicy={policy}
      initialCustomConnectors={customConnectors}
      initialBindings={bindings}
      projects={projects.map((p) => ({ id: p.id, name: p.name }))}
    />
  );
}
