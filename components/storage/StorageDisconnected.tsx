import Link from "next/link";
import { EmptyState } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";
import type { AdapterHealth } from "@/lib/adapter/types";

export function StorageDisconnected({ health }: { health: AdapterHealth }) {
  return (
    <div className="storage-grid">
      <section className="card span-2">
        <header className="card-head">
          <div className="card-heading">
            <h2 className="card-title">Capacity</h2>
            <p className="card-sub">No capacity figures are available without a connection.</p>
          </div>
          <div className="card-actions">
            <span className="badge badge-warning">Disconnected</span>
          </div>
        </header>
        <div className="card-body">
          <div className="callout callout-accent">
            <div className="callout-icon">
              <Icon name="plug" size={15} />
            </div>
            <div className="callout-main">
              <div className="callout-title">Storage is not connected</div>
              <div className="callout-text">
                {health.message ??
                  "Capacity, categories and the explorer are read from the Unrift adapter. Nothing is approximated here."}
              </div>
            </div>
            <Link href="/settings#connection" className="btn btn-secondary btn-sm">
              Connection settings
            </Link>
          </div>
          <div className="three-grid" style={{ marginTop: 16 }}>
            <div className="metric">
              <div className="metric-label">Used</div>
              <div className="metric-value">—</div>
              <div className="metric-meta">Requires a live adapter</div>
            </div>
            <div className="metric">
              <div className="metric-label">Free</div>
              <div className="metric-value">—</div>
              <div className="metric-meta">Requires a live adapter</div>
            </div>
            <div className="metric">
              <div className="metric-label">Categories</div>
              <div className="metric-value">—</div>
              <div className="metric-meta">Requires a live adapter</div>
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <div className="card-heading">
            <h2 className="card-title">Explorer</h2>
            <p className="card-sub">Read-only hierarchy.</p>
          </div>
          <span className="badge badge-mono">Read-only</span>
        </header>
        <div className="card-body">
          <EmptyState
            icon="folder"
            title="No objects to browse"
            text="The folder tree appears once the panel can list directories through the adapter."
          />
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <div className="card-heading">
            <h2 className="card-title">Integrity</h2>
            <p className="card-sub">Checksum sweep across the archive.</p>
          </div>
        </header>
        <div className="card-body">
          <EmptyState
            compact
            icon="shield"
            title="Integrity checks unavailable"
            text="Checks require storage access through the adapter."
          />
        </div>
        <div className="card-foot">
          <span className="meta">No checks have been run.</span>
        </div>
      </section>

      <section className="card span-2" id="backups">
        <header className="card-head">
          <div className="card-heading">
            <h2 className="card-title">Backups</h2>
            <p className="card-sub">Snapshot history and restore.</p>
          </div>
        </header>
        <div className="card-body">
          <EmptyState
            icon="restore"
            title="Backup history unavailable"
            text="There is no backup history to show until the panel is connected. No placeholder snapshots are invented."
          />
        </div>
      </section>
    </div>
  );
}
