import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import { swrFetch } from "@/lib/adapter/cache";

export const dynamic = "force-dynamic";

export default async function DevicesPage() {
  const adapter = getAdapter();
  const hRes = await swrFetch("adapter:health", () => adapter.health(), { ttlMs: 30_000, coldTimeoutMs: 1200 });
  const health = hRes.value;
  const dRes =
    health?.status === "connected"
      ? await swrFetch("adapter:devices", () => adapter.listDevices(), { ttlMs: 30_000, coldTimeoutMs: 1200 })
      : { value: [] };
  const devices = dRes.value ?? [];
  const statusLabel = health?.status ?? "warming";
  return (
    <>
      <PageHeader title="Devices" subtitle="Paired desktops, servers, mobile clients, and revocation history.">
        <Link href="/settings#pairing" className="btn btn-primary btn-sm">Pair device</Link>
      </PageHeader>
      <div className="page-body">
        <div className="ws-table-wrap">
          <table className="ws-table">
            <thead><tr><th>Name</th><th>Kind</th><th>Status</th><th>Platform</th><th>Version</th><th>Last seen</th></tr></thead>
            <tbody>
              {devices.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--text-faint)" }}>No paired devices reported ({statusLabel}).</td></tr>
              ) : (
                devices.map((d) => (
                  <tr key={d.id}>
                    <td style={{ fontWeight: 550 }}>{d.name}</td>
                    <td>{d.kind}</td>
                    <td><span className={d.status === "online" ? "pill pill-success" : "pill"}>{d.status}</span></td>
                    <td>{d.platform}</td>
                    <td className="mono">{d.version}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{d.lastSeenAt}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
