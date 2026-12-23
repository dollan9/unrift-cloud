"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/Icon";

export interface SectionTab {
  href: string;
  label: string;
  icon?: IconName;
  badge?: number;
  exact?: boolean;
}

export function SectionTabs({
  tabs,
  ariaLabel = "Section navigation",
}: {
  tabs: SectionTab[];
  ariaLabel?: string;
}) {
  const pathname = usePathname();
  return (
    <nav className="ws-subnav" aria-label={ariaLabel}>
      {tabs.map((tab) => {
        const active = tab.exact
          ? pathname === tab.href
          : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className="ws-subnav-tab"
            aria-current={active ? "page" : undefined}
          >
            {tab.icon ? <Icon name={tab.icon} size={13.5} /> : null}
            <span>{tab.label}</span>
            {tab.badge ? <span className="ws-subnav-badge">{tab.badge}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
