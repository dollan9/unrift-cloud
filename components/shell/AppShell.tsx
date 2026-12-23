"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import type { ComponentHealth } from "@/lib/workspace/types";
import { CommandPalette } from "./CommandPalette";
import { LogoMark, Wordmark } from "./Logo";

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  badge?: number;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

function healthDotClass(status: string): string {
  if (status === "healthy") return "dot-success";
  if (status === "degraded") return "dot-warning";
  if (status === "unavailable") return "dot-danger";
  return "dot-muted";
}

export function AppShell({
  systemHealth: initialHealth,
  account,
  version,
  pendingApprovals = 0,
  children,
}: {
  systemHealth: {
    overall: "healthy" | "degraded" | "unavailable";
    components: ComponentHealth[];
    checkedAt: string;
  };
  account: { name: string; email: string };
  version: string;
  pendingApprovals?: number;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [systemHealth, setSystemHealth] = useState(initialHealth);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [healthOpen, setHealthOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    workspace: true,
    intelligence: true,
    insights: false,
    system: true,
  });

  const groups: NavGroup[] = [
    {
      id: "workspace",
      label: "Workspace",
      items: [
        { href: "/", label: "Home", icon: "home" },
        { href: "/today", label: "Today", icon: "calendar" },
        { href: "/projects", label: "Projects", icon: "projects" },
        { href: "/tasks", label: "Tasks & Issues", icon: "tasks" },
        { href: "/roadmaps", label: "Roadmaps", icon: "roadmap" },
        { href: "/knowledge", label: "Knowledge", icon: "knowledge" },
        { href: "/databases", label: "Databases", icon: "table" },
        { href: "/channels", label: "Channels", icon: "channels" },
        { href: "/calendar", label: "Calendar", icon: "calendar" },
        { href: "/files", label: "Files", icon: "file-text" },
      ],
    },
    {
      id: "intelligence",
      label: "Intelligence",
      items: [
        { href: "/ai", label: "AI Center", icon: "ai" },
        { href: "/memory", label: "Memory", icon: "brain" },
        { href: "/rules", label: "Rules", icon: "shield" },
        { href: "/skills", label: "Skills", icon: "sparkles" },
        { href: "/intelligence/software", label: "Software Intel", icon: "cpu" },
        { href: "/intelligence/domain", label: "Domain Intel", icon: "globe" },
        { href: "/universe", label: "Universe", icon: "universe" },
        { href: "/automations", label: "Automations", icon: "automations", badge: pendingApprovals || undefined },
      ],
    },
    {
      id: "insights",
      label: "Insights",
      items: [
        { href: "/analytics/projects", label: "Project Analytics", icon: "analytics" },
        { href: "/analytics/ai", label: "AI Activity", icon: "activity" },
        { href: "/analytics/social", label: "YouTube & Social", icon: "external" },
      ],
    },
    {
      id: "system",
      label: "System",
      items: [
        { href: "/connections", label: "Connections", icon: "plug" },
        { href: "/integrations", label: "Integrations", icon: "code" },
        { href: "/storage", label: "Storage", icon: "drive" },
        { href: "/devices", label: "Devices", icon: "devices" },
        { href: "/sync", label: "Synchronization", icon: "refresh" },
        { href: "/backups", label: "Backups & Recovery", icon: "restore" },
        { href: "/audit", label: "Audit Log", icon: "audit" },
        { href: "/settings", label: "Settings", icon: "settings" },
      ],
    },
  ];

  useEffect(() => {
    setDrawerOpen(false);
    setHealthOpen(false);
  }, [pathname]);

  // Fetch component health asynchronously in the background (never blocks tab switches)
  useEffect(() => {
    let active = true;
    const loadHealth = () => {
      fetch("/api/workspace/health", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data && Array.isArray(data.components)) {
            setSystemHealth(data);
          }
        })
        .catch(() => {
          // Keep last known health; never crash navigation
        });
    };
    loadHealth();
    const timer = window.setInterval(loadHealth, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCmdOpen((v) => !v);
      } else if (event.key === "Escape") {
        setDrawerOpen(false);
        setHealthOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function toggleTheme() {
    const current = document.documentElement.dataset.theme || "system";
    const resolvedDark =
      current === "dark" ||
      (current === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const next = resolvedDark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      await fetch("/api/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: next }),
      });
      router.refresh();
    } catch {
      // Visual toggle already applied
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  const initial = account.name.trim().charAt(0).toUpperCase() || "U";
  const overallLabel =
    systemHealth.components.length === 0
      ? "Checking status…"
      : systemHealth.overall === "healthy"
        ? "All systems healthy"
        : systemHealth.overall === "degraded"
          ? "Partial / degraded"
          : "System unavailable";

  return (
    <>
      {drawerOpen ? (
        <div
          className="mobile-drawer-overlay"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />

      <aside
        id="primary-navigation"
        className="sidebar"
        data-open={drawerOpen}
        data-collapsed={collapsed}
        aria-label="Primary navigation"
      >
        <div className="sidebar-brand">
          <LogoMark />
          <Wordmark />
          <button
            type="button"
            className="icon-button desktop-only"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            style={{ marginLeft: "auto" }}
          >
            <Icon name="sidebar" size={14} />
          </button>
          <button
            type="button"
            className="icon-button mobile-only"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close menu"
            style={{ marginLeft: "auto" }}
          >
            <Icon name="close" size={15} />
          </button>
        </div>

        <button
          type="button"
          className="sidebar-cmd-trigger"
          onClick={() => setCmdOpen(true)}
          aria-label="Open command palette"
        >
          <Icon name="search" size={13} />
          <span className="cmd-trigger-label">Search…</span>
          <span className="cmd-kbd">⌘K</span>
        </button>

        <nav className="sidebar-nav">
          {groups.map((group) => {
            const isOpen = collapsed || openGroups[group.id] !== false;
            return (
              <div key={group.id} className="nav-group">
                {!collapsed ? (
                  <button
                    type="button"
                    className="nav-group-header"
                    onClick={() =>
                      setOpenGroups((prev) => ({ ...prev, [group.id]: !isOpen }))
                    }
                    aria-expanded={isOpen}
                  >
                    <span>{group.label}</span>
                    <Icon name={isOpen ? "chevron-down" : "chevron-right"} size={11} />
                  </button>
                ) : null}
                {isOpen
                  ? group.items.map((item) => {
                      const active =
                        item.href === "/"
                          ? pathname === "/"
                          : pathname === item.href || pathname.startsWith(`${item.href}/`);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className="nav-item"
                          aria-current={active ? "page" : undefined}
                          title={collapsed ? item.label : undefined}
                        >
                          <Icon name={item.icon} size={14} />
                          <span className="nav-item-label">{item.label}</span>
                          {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
                        </Link>
                      );
                    })
                  : null}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="health-trigger">
            <button
              type="button"
              className="connection-chip"
              style={{ width: "100%", border: "none", cursor: "pointer", background: "transparent", textAlign: "left" }}
              onClick={() => setHealthOpen((v) => !v)}
              aria-expanded={healthOpen}
              aria-label={`System health: ${overallLabel}`}
            >
              <span className={`dot ${healthDotClass(systemHealth.overall)}`} />
              <span className="conn-title">{overallLabel}</span>
            </button>

            {healthOpen ? (
              <div className="health-popover" role="dialog" aria-label="Component health">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                  <strong style={{ fontSize: 12.5 }}>Component health</strong>
                  <button type="button" className="icon-button" onClick={() => setHealthOpen(false)} aria-label="Close health popover">
                    <Icon name="close" size={13} />
                  </button>
                </div>
                {systemHealth.components.map((c) => (
                  <div className="health-row" key={c.id}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 500 }}>
                        <span className={`dot ${healthDotClass(c.status)}`} />
                        <span>{c.label}</span>
                      </div>
                      {c.message ? (
                        <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 2 }}>
                          {c.message}
                        </div>
                      ) : null}
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)", whiteSpace: "nowrap" }}>
                      {c.latencyMs !== null ? `${c.latencyMs}ms` : c.status}
                    </span>
                  </div>
                ))}
                <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
                  <Link href="/settings#connection" className="btn btn-secondary btn-sm" onClick={() => setHealthOpen(false)}>
                    Diagnostics
                  </Link>
                </div>
              </div>
            ) : null}
          </div>

          <div className="sidebar-actions">
            <button
              type="button"
              className="icon-button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              title="Toggle light / dark"
            >
              <Icon name="sun" size={15} />
            </button>
            <div className="sidebar-user grow">
              <span className="avatar">{initial}</span>
              <span className="user-meta grow">
                <span className="user-name" title={account.email}>
                  {account.name}
                </span>
              </span>
            </div>
            <button
              type="button"
              className="icon-button"
              onClick={signOut}
              disabled={signingOut}
              aria-label="Sign out"
              title="Sign out"
            >
              <Icon name="logout" size={15} />
            </button>
          </div>
        </div>
      </aside>

      <div className="app-frame">
        <header className="topbar">
          <LogoMark size={22} />
          <span className="topbar-title">Unrift Cloud</span>
          <span className="topbar-spacer" />
          <button
            type="button"
            className="icon-button"
            onClick={() => setCmdOpen(true)}
            aria-label="Search or command"
          >
            <Icon name="search" size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
          >
            <Icon name="sun" size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            aria-expanded={drawerOpen}
            aria-controls="primary-navigation"
          >
            <Icon name="menu" size={17} />
          </button>
        </header>

        <main className="app-main">{children}</main>

        <footer className="page-footer">
          <span>Unrift Cloud · v{version}</span>
          <span>·</span>
          <span>{overallLabel}</span>
        </footer>
      </div>
    </>
  );
}
