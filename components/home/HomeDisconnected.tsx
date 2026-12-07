import Link from "next/link";
import { EmptyState } from "@/components/ui/PageHeader";
import { Icon, type IconName } from "@/components/ui/Icon";
import type { AdapterHealth } from "@/lib/adapter/types";

const READY_ITEMS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: "folder",
    title: "Projects & agents",
    text: "Active projects, registered agents and what each one is working on.",
  },
  {
    icon: "check",
    title: "Completed work",
    text: "Tasks closed for the selected day, split into verified and unverified.",
  },
  {
    icon: "refresh",
    title: "Changes & lessons",
    text: "Important changes, new knowledge, lessons learned and decisions.",
  },
  {
    icon: "storage",
    title: "Storage today",
    text: "Objects added, bytes written and current capacity across categories.",
  },
  {
    icon: "shield",
    title: "Connection health",
    text: "Handshake status, protocol version, latency and the live event stream.",
  },
  {
    icon: "restore",
    title: "Backup health",
    text: "Last snapshot, next run, integrity result and the history behind it.",
  },
];

export function HomeDisconnected({ health }: { health: AdapterHealth }) {
  return (
    <div className="home-grid">
      <div className="home-main">
        <div className="callout callout-accent">
          <div className="callout-icon">
            <Icon name="plug" size={15} />
          </div>
          <div className="callout-main">
            <div className="callout-title">No live Unrift connection</div>
            <div className="callout-text">
              {health.message ??
                "This panel is not configured with a Unrift endpoint. Nothing is simulated here — the overview stays empty until a verified connection exists."}
            </div>
          </div>
          <span className="badge badge-warning">Disconnected</span>
        </div>

        <section className="card">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">What this page shows once connected</h2>
              <p className="card-sub">
                Read-only data, scoped to the selected day and your Unrift instance.
              </p>
            </div>
          </header>
          <div className="card-body">
            <div className="three-grid">
              {READY_ITEMS.map((item) => (
                <div className="row-item readiness-row" key={item.title}>
                  <div className="row-icon">
                    <Icon name={item.icon} size={12} />
                  </div>
                  <div className="row-main">
                    <div className="row-title">{item.title}</div>
                    <div className="row-detail">{item.text}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="card">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">Connect in three steps</h2>
              <p className="card-sub">Performed once by the operator of this deployment.</p>
            </div>
          </header>
          <div className="card-body">
            <ol className="bullet-list">
              <li>
                <span className="bullet">1</span>
                <div>
                  <div className="text-strong">Configure the adapter</div>
                  <div className="meta">
                    Set the Unrift endpoint and a read-only API token for this deployment.
                  </div>
                </div>
              </li>
              <li>
                <span className="bullet">2</span>
                <div>
                  <div className="text-strong">Complete the handshake</div>
                  <div className="meta">
                    The panel verifies protocol version 1.0, identity and capabilities before
                    rendering any data.
                  </div>
                </div>
              </li>
              <li>
                <span className="bullet">3</span>
                <div>
                  <div className="text-strong">Pair devices</div>
                  <div className="meta">
                    Issue a short-lived one-time code in Settings for each agent or device you
                    want to allow.
                  </div>
                </div>
              </li>
            </ol>
          </div>
          <div className="card-foot">
            <Link href="/settings#connection" className="btn btn-secondary btn-sm">
              <Icon name="plug" size={13} />
              Connection settings
            </Link>
            <Link href="/storage" className="btn btn-ghost btn-sm">
              Storage readiness
              <Icon name="chevron-right" size={12} />
            </Link>
          </div>
        </section>
      </div>

      <aside className="home-rail">
        <section className="card">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">Readiness</h2>
              <p className="card-sub">Honest status, no placeholder numbers.</p>
            </div>
          </header>
          <div className="card-body" style={{ paddingTop: 10 }}>
            <div className="kv">
              <div className="kv-row">
                <span className="kv-key">Adapter</span>
                <span className="kv-value">Unconfigured</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Protocol</span>
                <span className="kv-value mono">{health.protocolVersion}</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Endpoint</span>
                <span className="kv-value">—</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Data policy</span>
                <span className="kv-value">Read-only</span>
              </div>
            </div>
          </div>
          <div className="card-foot">
            <span className="meta">No production data has been read or written.</span>
          </div>
        </section>

        <section className="card">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">Today</h2>
              <p className="card-sub">Empty by design until a connection exists.</p>
            </div>
          </header>
          <div className="card-body">
            <EmptyState
              compact
              icon="activity"
              title="No activity available"
              text="Activity, storage and backup health require a live Unrift connection."
            />
          </div>
        </section>
      </aside>
    </div>
  );
}
