import { Icon } from "@/components/ui/Icon";
import type { AdapterHealth } from "@/lib/adapter/types";

const STEPS = [
  {
    title: "Configure the adapter",
    text: "Set the Unrift base URL and a read-only API token in the deployment environment.",
  },
  {
    title: "Verify the handshake",
    text: "Protocol 1.0, operator identity and enabled capabilities are checked before any read.",
  },
  {
    title: "Confirm storage access",
    text: "Listing, HEAD metadata, ranged downloads and SHA-256 checksums must be available.",
  },
  {
    title: "Enable backup history",
    text: "Snapshot history and restore requests appear once the backup capability is granted.",
  },
];

const SURFACES = [
  { surface: "Capacity", requires: "storage", note: "Totals, categories and alert threshold" },
  { surface: "Explorer", requires: "explorer", note: "Read-only directory listing and metadata" },
  { surface: "Downloads", requires: "downloads", note: "Streamed, checksum-verified transfers" },
  { surface: "Backups", requires: "backups", note: "Snapshot history with created, size and files" },
  { surface: "Integrity", requires: "integrity", note: "SHA-256 sweep over stored objects" },
  { surface: "Restore", requires: "restore", note: "Preview first, then explicit confirmation" },
];

export function StorageDisconnected({ health }: { health: AdapterHealth }) {
  return (
    <div className="section-stack">
      <section className="activation">
        <header className="activation-head">
          <div className="activation-glyph">
            <Icon name="storage" size={14} />
          </div>
          <div className="activation-head-main">
            <div className="activation-title">Storage is not connected</div>
            <p className="activation-text">
              {health.message ??
                "Capacity, categories, the explorer and backups are read from the Unrift adapter. Nothing is approximated here."}
            </p>
          </div>
          <span className="badge badge-warning">Disconnected</span>
        </header>

        <div className="activation-body">
          <div className="activation-col">
            <div className="activation-col-title">
              <span>Activation checklist</span>
              <span className="activation-col-count">0 / 4 complete</span>
            </div>
            <ol className="step-list">
              {STEPS.map((step, index) => (
                <li className="step" key={step.title}>
                  <span className="step-marker">{index + 1}</span>
                  <div className="step-body">
                    <div className="step-title">{step.title}</div>
                    <p className="step-text">{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="activation-note">
              <Icon name="lock" size={12} />
              <span>Configuration is deployment-only. No credentials are entered here.</span>
            </div>
          </div>

          <div className="activation-col">
            <div className="activation-col-title">Protocol status</div>
            <div className="status-table">
              <div className="status-table-row">
                <span className="status-table-key">Endpoint</span>
                <span className="status-table-value">Not configured</span>
              </div>
              <div className="status-table-row">
                <span className="status-table-key">Protocol</span>
                <span className="status-table-value mono">{health.protocolVersion}</span>
              </div>
              <div className="status-table-row">
                <span className="status-table-key">Access</span>
                <span className="status-table-value">Read-only</span>
              </div>
              <div className="status-table-row">
                <span className="status-table-key">Categories</span>
                <span className="status-table-value">Unavailable</span>
              </div>
              <div className="status-table-row">
                <span className="status-table-key">Backups</span>
                <span className="status-table-value">No history</span>
              </div>
              <div className="status-table-row">
                <span className="status-table-key">Integrity</span>
                <span className="status-table-value">Not run</span>
              </div>
            </div>

            <div className="env-block">
              <div className="env-block-head">
                <span>Storage capabilities</span>
                <span className="mono">adapter v1</span>
              </div>
              <div className="env-lines">
                {"storage · explorer · downloads\nbackups · restore · integrity"}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <div className="card-heading">
            <h2 className="card-title">Surface readiness</h2>
            <p className="card-sub">
              Each surface activates independently as the adapter confirms its capability.
            </p>
          </div>
        </header>
        <div className="table-wrap">
          <table className="table surface-table">
            <thead>
              <tr>
                <th scope="col">Surface</th>
                <th scope="col">Requires</th>
                <th scope="col">Detail</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {SURFACES.map((row) => (
                <tr key={row.surface}>
                  <td className="cell-strong">{row.surface}</td>
                  <td className="cell-mono">{row.requires}</td>
                  <td className="cell-muted">{row.note}</td>
                  <td>
                    <span className="status-line">
                      <span className="dot dot-muted" />
                      Pending
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-foot">
          <span className="meta">
            No placeholder numbers are rendered. Access remains read-only.
          </span>
        </div>
      </section>
    </div>
  );
}
