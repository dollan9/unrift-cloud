import { GatewayTesterClient } from "@/components/workspace/GatewayTesterClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { GATEWAY_CAPABILITIES } from "@/lib/workspace/gateway";

export const dynamic = "force-dynamic";

export default function IntegrationsPage() {
  return (
    <>
      <PageHeader title="Integrations" subtitle="Unified MCP & Code Mode gateway (unrift-gateway/1) with 22 scoped operations." />
      <div className="page-body">
        <GatewayTesterClient capabilities={GATEWAY_CAPABILITIES} />
      </div>
    </>
  );
}
