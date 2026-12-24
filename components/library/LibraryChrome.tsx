"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/ui/Icon";

export function LibraryKindNav() {
  const pathname = usePathname();
  return (
    <nav className="lib-kind-nav" aria-label="Library">
      <Link href="/skills" className="lib-kind-link" aria-current={pathname.startsWith("/skills") ? "page" : undefined}>
        Skills
      </Link>
      <Link href="/plugins" className="lib-kind-link" aria-current={pathname.startsWith("/plugins") ? "page" : undefined}>
        Plugins
      </Link>
    </nav>
  );
}

export function LibraryScopeTabs({
  allLabel,
  createdLabel,
  tab,
  onTab,
}: {
  allLabel: string;
  createdLabel: string;
  tab: "all" | "created";
  onTab: (tab: "all" | "created") => void;
}) {
  return (
    <div className="lib-scope" role="tablist" aria-label="Library views">
      <button type="button" role="tab" className="lib-scope-tab" aria-selected={tab === "all"} onClick={() => onTab("all")}>
        {allLabel}
      </button>
      <button
        type="button"
        role="tab"
        className="lib-scope-tab"
        aria-selected={tab === "created"}
        onClick={() => onTab("created")}
      >
        {createdLabel}
      </button>
    </div>
  );
}

export function LibrarySearch({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <label className="lib-search-field">
      <Icon name="search" size={15} />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
      />
    </label>
  );
}
