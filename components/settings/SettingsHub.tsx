"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import type { ComponentHealth } from "@/lib/workspace/types";

interface SettingsNavItem {
  id: string;
  label: string;
  icon: IconName;
  href?: string;
  keywords: string;
}

interface SettingsNavGroup {
  label: string;
  items: SettingsNavItem[];
}

const NAV_GROUPS: SettingsNavGroup[] = [
  {
    label: "System",
    items: [
      { id: "overview", label: "Overview & Health", icon: "activity", keywords: "health status diagnostics database blob adapter" },
      { id: "configuration", label: "Workspace & Policies", icon: "settings", keywords: "general appearance theme account security hidrive pairing backup policy" },
    ],
  },
  {
    label: "Infrastructure",
    items: [
      { id: "devices", label: "Devices", icon: "devices", href: "/devices", keywords: "desktop pairing connect mac linux windows" },
      { id: "sync", label: "Synchronization", icon: "refresh", href: "/sync", keywords: "conflicts cursor delta sync bidirectional" },
      { id: "storage", label: "Storage", icon: "drive", href: "/storage", keywords: "blob files space usage quota hidrive" },
      { id: "backups", label: "Backups & Recovery", icon: "restore", href: "/backups", keywords: "snapshot restore retention schedule" },
    ],
  },
  {
    label: "Access & Governance",
    items: [
      { id: "ai-access", label: "AI Access & Connections", icon: "plug", href: "/connections", keywords: "mcp oauth token agent api permissions" },
      { id: "integrations", label: "Integration Policies", icon: "code", href: "/integrations", keywords: "composio apps connectors webhooks" },
      { id: "audit", label: "Audit Log", icon: "audit", href: "/audit", keywords: "security events history log actions" },
    ],
  },
];

function dotClass(status: string): string {
  if (status === "healthy") return "dot-success";
  if (status === "degraded") return "dot-warning";
  if (status === "unavailable") return "dot-danger";
  return "dot-muted";
}

function actionForComponent(id: string): { label: string; href: string } {
  switch (id) {
    case "sync":
      return { label: "Inspect Sync", href: "/sync" };
    case "aiGateway":
      return { label: "Manage Connections", href: "/connections" };
    case "blobStorage":
    case "adapter":
      return { label: "Open Storage", href: "/storage" };
    case "auth":
      return { label: "Security Settings", href: "#configuration" };
    default:
      return { label: "Open Audit Log", href: "/audit" };
  }
}

export function SettingsHub({
  systemHealth,
  children,
}: {
  systemHealth: {
    overall: "healthy" | "degraded" | "unavailable";
    components: ComponentHealth[];
    checkedAt: string;
  };
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"overview" | "configuration">("overview");

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NAV_GROUPS;
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          i.keywords.toLowerCase().includes(q),
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  const degraded = systemHealth.components.filter(
    (c) => c.status === "degraded" || c.status === "unavailable",
  );
  const healthyCount = systemHealth.components.filter((c) => c.status === "healthy").length;

  return (
    <div className="settings-hub">
      <aside className="settings-hub-nav" aria-label="Settings navigation">
        <div className="settings-hub-search">
          <Icon name="search" size={13} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search settings…"
            aria-label="Search settings"
          />
        </div>

        {filteredGroups.map((group) => (
          <div key={group.label}>
            <div className="settings-hub-group-label">{group.label}</div>
            {group.items.map((item) =>
              item.href ? (
                <Link key={item.id} href={item.href} className="settings-hub-item">
                  <Icon name={item.icon} size={14} />
                  <span>{item.label}</span>
                </Link>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  className="settings-hub-item"
                  data-active={activeTab === item.id}
                  onClick={() => setActiveTab(item.id as "overview" | "configuration")}
                >
                  <Icon name={item.icon} size={14} />
                  <span>{item.label}</span>
                </button>
              ),
            )}
          </div>
        ))}
      </aside>

      <div className="settings-hub-body">
        <section
          id="overview"
          className="ws-card"
          style={{
            display: activeTab === "overview" || query.trim().length > 0 ? "block" : "none",
          }}
        >
          <div className="ws-card-head">
            <div>
              <h2 className="ws-card-title" style={{ fontSize: 14.5 }}>
                System Health &amp; Readiness
              </h2>
              <p style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 3 }}>
                {systemHealth.overall === "healthy"
                  ? `All ${healthyCount} checked components are operating normally.`
                  : `${degraded.length} component${degraded.length === 1 ? "" : "s"} need attention.`}
              </p>
            </div>
            <span
              className={`ws-pill ${
                systemHealth.overall === "healthy"
                  ? "ws-pill-success"
                  : systemHealth.overall === "degraded"
                    ? "ws-pill-warning"
                    : "ws-pill-danger"
              }`}
            >
              <span className={`dot ${dotClass(systemHealth.overall)}`} />
              {systemHealth.overall === "healthy"
                ? "Healthy"
                : systemHealth.overall === "degraded"
                  ? "Degraded"
                  : "Unavailable"}
            </span>
          </div>

          <div className="inbox-list">
            {systemHealth.components.map((c) => {
              const action = actionForComponent(c.id);
              return (
                <div key={c.id} className="inbox-row" style={{ alignItems: "center" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className={`dot ${dotClass(c.status)}`} />
                      <span className="inbox-row-title">{c.label}</span>
                      <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {c.latencyMs !== null ? `${c.latencyMs} ms` : c.status}
                      </span>
                    </div>
                    <div className="inbox-row-desc">{c.message}</div>
                  </div>
                  {action.href.startsWith("#") ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setActiveTab("configuration")}
                    >
                      {action.label}
                    </button>
                  ) : (
                    <Link href={action.href} className="btn btn-secondary btn-sm">
                      {action.label}
                    </Link>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Last checked {new Date(systemHealth.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setActiveTab("configuration")}
            >
              Manage Policies &amp; Account
            </button>
          </div>
        </section>

        <section
          id="configuration"
          style={{
            display: activeTab === "configuration" || query.trim().length > 0 ? "block" : "none",
          }}
        >
          {children}
        </section>
      </div>
    </div>
  );
}
