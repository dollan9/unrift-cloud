import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAdapter } from "@/lib/adapter";
import { swrFetch } from "@/lib/adapter/cache";
import { formatBytes } from "@/lib/format/bytes";

export const dynamic = "force-dynamic";

export default async function BackupsPage() {
  const adapter = getAdapter();
  const hRes = await swrFetch("adapter:health", () => adapter.health(), { ttlMs: 30_000, coldTimeoutMs: 1200 });
  const health = hRes.value;
  const bRes =
    health?.status === "connected"
      ? await swrFetch("adapter:backups:20", () => adapter.listBackups({ limit: 20 }), { ttlMs: 30_000, coldTimeoutMs: 1200 })
      : { value: null };
  const page = bRes.value;
  const statusLabel = health?.status ?? "warming";
  return (
    <>
      <PageHeader title="Backups & Recovery" subtitle="Versioned archives, integrity checks, and isolated restores.">
        <Link href="/storage" className="btn btn-secondary btn-sm">Open Storage & Restore</Link>
        <Link href="/sync" className="btn btn-primary btn-sm">Export Workspace Snapshot</Link>
      </PageHeader>
      <div className="page-body">
        <div className="ws-table-wrap">
          <table className="ws-table">
            <thead><tr><th>ID</th><th>Created</th><th>Type</th><th>Size</th><th>Files</th><th>Status</th><th>Integrity</th></tr></thead>
            <tbody>
              {!page || page.items.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--text-faint)" }}>No backups reported ({statusLabel}).</td></tr>
              ) : (
                page.items.map((b) => (
                  <tr key={b.id}>
                    <td className="mono">{b.id}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{b.createdAt}</td>
                    <td>{b.type}</td>
                    <td className="mono">{formatBytes(b.bytes, 1)}</td>
                    <td className="mono">{b.fileCount}</td>
                    <td><span className="pill">{b.status}</span></td>
                    <td><span className={b.integrity === "verified" ? "pill pill-success" : "pill"}>{b.integrity}</span></td>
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
