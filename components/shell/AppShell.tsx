"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { AdapterHealth } from "@/lib/adapter/types";
import { Icon, type IconName } from "@/components/ui/Icon";
import { LogoMark, Wordmark } from "./Logo";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/storage", label: "Storage", icon: "storage" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

function connectionPresentation(health: AdapterHealth) {
  if (health.mode === "mock") {
    return { dot: "dot-warning", title: "Test environment", sub: "Mock adapter · synthetic data" };
  }
  if (health.status === "connected") {
    return {
      dot: "dot-success",
      title: "Connected",
      sub: health.endpointLabel || "Unrift backend",
    };
  }
  if (health.status === "degraded") {
    return {
      dot: "dot-warning",
      title: "Degraded",
      sub: health.endpointLabel || "Unrift backend",
    };
  }
  return { dot: "dot-muted", title: "Not connected", sub: "No Unrift backend" };
}

export function AppShell({
  health,
  account,
  version,
  children,
}: {
  health: AdapterHealth;
  account: { name: string; email: string };
  version: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const connection = connectionPresentation(health);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [drawerOpen]);

  async function setTheme(theme: "light" | "dark") {
    document.documentElement.dataset.theme = theme;
    try {
      await fetch("/api/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme }),
      });
      router.refresh();
    } catch {
      // The visual change already applied; next navigation will retry naturally.
    }
  }

  async function toggleTheme() {
    const current = document.documentElement.dataset.theme || "system";
    const resolvedDark =
      current === "dark" ||
      (current === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    await setTheme(resolvedDark ? "light" : "dark");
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

  return (
    <>
      {drawerOpen ? (
        <div
          className="mobile-drawer-overlay"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      <aside className="sidebar" data-open={drawerOpen} aria-label="Primary navigation">
        <div className="sidebar-brand">
          <LogoMark />
          <Wordmark />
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

        <nav className="sidebar-nav">
          <div className="nav-label">Workspace</div>
          {NAV.map((item) => {
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className="nav-item"
                aria-current={active ? "page" : undefined}
              >
                <Icon name={item.icon} size={15} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-spacer" />

        <div className="sidebar-foot">
          <Link
            href="/settings#connection"
            className="connection-chip"
            aria-label={`Connection status: ${connection.title}`}
          >
            <span className={`dot ${connection.dot}`} style={{ marginTop: 5 }} />
            <span className="conn-body">
              <span className="conn-title">{connection.title}</span>
              <span className="conn-sub">{connection.sub}</span>
            </span>
          </Link>

          <div className="sidebar-actions">
            <button
              type="button"
              className="icon-button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              title="Toggle light / dark"
            >
              <span className="theme-icon-light">
                <Icon name="sun" size={15} />
              </span>
            </button>
            <div className="sidebar-user grow">
              <span className="avatar">{initial}</span>
              <span className="user-meta grow">
                <span className="user-name">{account.name}</span>
                <span className="user-role">Single operator</span>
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
          <span className="topbar-title">Unrift</span>
          <span className="topbar-spacer" />
          <span className={`dot ${connection.dot}`} aria-hidden="true" />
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
          >
            <Icon name="menu" size={17} />
          </button>
        </header>

        <main className="app-main">{children}</main>

        <footer className="page-footer">
          <span>Unrift Cloud · v{version} · Europe/Stockholm</span>
          <span>Private deployment · No third-party analytics</span>
        </footer>
      </div>
    </>
  );
}
