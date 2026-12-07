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

const STEPS = [
  {
    title: "Configure the adapter",
    text: "Set UNRIFT_ADAPTER=http and provide a base URL plus a read-only API token in the deployment environment.",
  },
  {
    title: "Verify the handshake",
    text: "The panel checks protocol 1.0, operator identity and capabilities before any data is requested.",
  },
  {
    title: "Pair a device",
    text: "Issue a short-lived one-time code in Settings for each agent or device allowed to reach Unrift.",
  },
  {
    title: "Review confirmed data",
    text: "The overview renders only activity the adapter confirms. Nothing is inferred or estimated.",
  },
];

export function HomeDisconnected({ health }: { health: AdapterHealth }) {
  return (
    <div className="home-grid">
      <div className="home-main">
        <section className="activation">
          <header className="activation-head">
            <div className="activation-glyph">
              <Icon name="plug" size={14} />
            </div>
            <div className="activation-head-main">
              <div className="activation-title">Connect Unrift to activate this panel</div>
              <p className="activation-text">
                {health.message ??
                  "This deployment has no Unrift endpoint. Nothing is simulated here — the overview stays empty until a verified connection exists."}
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
                  <span className="status-table-key">Adapter mode</span>
                  <span className="status-table-value">
                    {health.mode.charAt(0).toUpperCase() + health.mode.slice(1)}
                  </span>
                </div>
                <div className="status-table-row">
                  <span className="status-table-key">Protocol</span>
                  <span className="status-table-value mono">{health.protocolVersion}</span>
                </div>
                <div className="status-table-row">
                  <span className="status-table-key">Handshake</span>
                  <span className="status-table-value">Not started</span>
                </div>
                <div className="status-table-row">
                  <span className="status-table-key">Event stream</span>
                  <span className="status-table-value">Offline</span>
                </div>
                <div className="status-table-row">
                  <span className="status-table-key">Data policy</span>
                  <span className="status-table-value">Read-only</span>
                </div>
              </div>

              <div className="env-block">
                <div className="env-block-head">
                  <span>Required environment</span>
                  <span className="mono">Vercel</span>
                </div>
                <div className="env-lines">
                  {"UNRIFT_ADAPTER=http\nUNRIFT_BASE_URL=\nUNRIFT_API_TOKEN="}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="card">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">What activates with a connection</h2>
              <p className="card-sub">
                Read-only data, scoped to the selected day and your Unrift instance.
              </p>
            </div>
          </header>
          <div className="readiness-list">
            {READY_ITEMS.map((item) => (
              <div className="readiness-cell" key={item.title}>
                <Icon name={item.icon} size={14} />
                <div>
                  <div className="readiness-title">{item.title}</div>
                  <p className="readiness-text">{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <aside className="home-rail">
        <section className="card">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">Deployment</h2>
              <p className="card-sub">Verified facts about this instance.</p>
            </div>
          </header>
          <div className="card-body">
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
              <div className="kv-row">
                <span className="kv-key">Timezone</span>
                <span className="kv-value">Europe/Stockholm</span>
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
              title="No activity to report"
              text="The overview only renders activity confirmed by a live adapter."
            />
          </div>
        </section>
      </aside>
    </div>
  );
}
