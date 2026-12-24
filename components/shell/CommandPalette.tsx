"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/Icon";
import type { GlobalSearchResult } from "@/lib/workspace/types";

interface QuickAction {
  id: string;
  label: string;
  hint: string;
  href: string;
  icon: IconName;
}

const QUICK_ACTIONS: QuickAction[] = [
  { id: "go-home", label: "Go to Home", hint: "Workspace overview", href: "/", icon: "home" },
  { id: "go-inbox", label: "Go to Inbox", hint: "Approvals, conflicts & reviews", href: "/inbox", icon: "bell" },
  { id: "go-today", label: "Go to Today", hint: "Daily workspace", href: "/today", icon: "clock" },
  { id: "new-project", label: "Create Project", hint: "Workspace → Projects", href: "/projects?new=1", icon: "plus" },
  { id: "new-task", label: "Create Task", hint: "Workspace → Tasks & Issues", href: "/tasks?new=1", icon: "tasks" },
  { id: "new-doc", label: "Create Knowledge Document", hint: "Workspace → Knowledge", href: "/knowledge?new=1", icon: "knowledge" },
  { id: "go-db", label: "Open Structured Databases", hint: "Table / Board / Gallery", href: "/databases", icon: "table" },
  { id: "go-channels", label: "Open Channels", hint: "Messages & handoffs", href: "/channels", icon: "channels" },
  { id: "go-intel", label: "Open Intelligence Hub", hint: "Memory, rules, skills & lessons", href: "/intelligence", icon: "brain" },
  { id: "go-agents", label: "Open Agents Workforce", hint: "Autonomous AI employees", href: "/agents", icon: "cpu" },
  { id: "go-ai", label: "Open AI Center", hint: "Assistants & diagnostics", href: "/ai", icon: "ai" },
  { id: "go-integrations", label: "Open Integrations Marketplace", hint: "Connect external apps", href: "/integrations", icon: "plug" },
  { id: "go-memory", label: "Open Memory", hint: "Permanent memory", href: "/memory", icon: "brain" },
  { id: "go-rules", label: "Open Rules", hint: "Active rules & precedence", href: "/rules", icon: "shield" },
  { id: "go-skills", label: "Open Skills", hint: "Reusable skills", href: "/skills", icon: "sparkles" },
  { id: "go-universe", label: "Open Universe Graph", hint: "Entity relationships", href: "/universe", icon: "universe" },
  { id: "go-connections", label: "Open Connections Gateway", hint: "Connect AI hosts & MCP", href: "/connections", icon: "plug" },
  { id: "go-sync", label: "Inspect Synchronization", hint: "Cursor & conflicts", href: "/sync", icon: "refresh" },
  { id: "go-storage", label: "Open Storage", hint: "Files & downloads", href: "/storage", icon: "drive" },
  { id: "go-backups", label: "Open Backups & Recovery", hint: "Integrity & restore", href: "/backups", icon: "restore" },
  { id: "go-secrets", label: "Öppna Nycklar", hint: "API-nycklar & tokens, krypterade", href: "/secrets", icon: "key" },
  { id: "go-settings", label: "Open Settings", hint: "Account, TOTP & diagnostics", href: "/settings", icon: "settings" },
];

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GlobalSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults([]);
    setActiveIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/workspace/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { results?: GlobalSearchResult[] };
        setResults(data.results ?? []);
        setActiveIndex(0);
      } catch {
        // Ignore aborted searches
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  if (!open) return null;

  const filteredActions = query.trim()
    ? QUICK_ACTIONS.filter((a) =>
        `${a.label} ${a.hint}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : QUICK_ACTIONS;

  const combined = [
    ...results.map((r) => ({ id: r.id, label: r.title, hint: r.type, href: r.href, icon: "search" as IconName })),
    ...filteredActions,
  ];

  function go(href: string) {
    onClose();
    router.push(href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (combined.length ? (i + 1) % combined.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (combined.length ? (i - 1 + combined.length) % combined.length : 0));
    } else if (e.key === "Enter" && combined[activeIndex]) {
      e.preventDefault();
      go(combined[activeIndex]!.href);
    }
  }

  return (
    <div className="cmd-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="cmd-panel" onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="cmd-input-row">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="Search projects, tasks, knowledge, messages, or run a command…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {searching ? <span className="spinner" /> : <span className="cmd-kbd">ESC</span>}
        </div>
        <div className="cmd-list">
          {combined.length === 0 ? (
            <div style={{ padding: "24px 12px", textAlign: "center", fontSize: 12.5, color: "var(--text-faint)" }}>
              No matching records or commands.
            </div>
          ) : (
            combined.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className="cmd-item"
                data-active={idx === activeIndex}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => go(item.href)}
              >
                <Icon name={item.icon} size={14} />
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {item.label}
                </span>
                <span className="cmd-kbd">{item.hint}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
