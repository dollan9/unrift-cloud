import { PageHeader } from "@/components/ui/PageHeader";
import { getWorkspaceStore } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function AuditPage() {
  const entries = await getWorkspaceStore().listAudit(150);
  return (
    <>
      <PageHeader title="Audit Log" subtitle="Immutable, secret-redacted trail of workspace mutations, claims, approvals, and access checks." />
      <div className="page-body">
        <div className="ws-table-wrap">
          <table className="ws-table">
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Resource</th><th>Outcome</th><th>Detail</th></tr></thead>
            <tbody>
              {entries.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--text-faint)" }}>No audit entries recorded yet.</td></tr>
              ) : (
                entries.map((e) => (
                  <tr key={e.id}>
                    <td className="mono" style={{ fontSize: 11, whiteSpace: "nowrap" }}>{e.at}</td>
                    <td>{e.actorName}</td>
                    <td className="mono">{e.action}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{e.resourceType}:{e.resourceId}</td>
                    <td><span className={e.outcome === "ok" ? "pill pill-success" : e.outcome === "conflict" ? "pill pill-warning" : "pill pill-danger"}>{e.outcome}</span></td>
                    <td style={{ fontSize: 12 }}>{e.detail}</td>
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
