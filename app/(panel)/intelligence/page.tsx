import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { Icon, type IconName } from "@/components/ui/Icon";
import { SectionTabs } from "@/components/shell/SectionTabs";
import { INTELLIGENCE_TABS } from "@/components/shell/HubTabs";
import { getWorkspaceStore } from "@/lib/workspace";
import { listPlugins } from "@/lib/library/store";
import { OWNER_PRINCIPAL } from "@/lib/workspace/security";

export const metadata: Metadata = { title: "Intelligence" };
export const dynamic = "force-dynamic";

export default async function IntelligenceOverviewPage() {
  const store = getWorkspaceStore();
  const [memories, rules, skills, plugins, software, domain, lessons] = await Promise.all([
    store.listIntelligence({ kind: "memory" }, OWNER_PRINCIPAL).catch(() => []),
    store.listIntelligence({ kind: "rule" }, OWNER_PRINCIPAL).catch(() => []),
    store.listIntelligence({ kind: "skill" }, OWNER_PRINCIPAL).catch(() => []),
    listPlugins().catch(() => []),
    store.listIntelligence({ kind: "software" }, OWNER_PRINCIPAL).catch(() => []),
    store.listIntelligence({ kind: "domain" }, OWNER_PRINCIPAL).catch(() => []),
    store.listIntelligence({ kind: "lesson" }, OWNER_PRINCIPAL).catch(() => []),
  ]);

  const sections: {
    href: string;
    title: string;
    description: string;
    count: number;
    icon: IconName;
  }[] = [
    {
      href: "/memory",
      title: "Memory",
      description: "Persistent facts, user preferences, and verified cross-session context.",
      count: memories.length,
      icon: "sparkles",
    },
    {
      href: "/rules",
      title: "Rules & Governance",
      description: "Hard rules and guidelines enforced across every connected assistant.",
      count: rules.length,
      icon: "shield",
    },
    {
      href: "/skills",
      title: "Skills",
      description: "Reusable procedures, toolchains, and operational playbooks.",
      count: skills.length,
      icon: "layers",
    },
    {
      href: "/plugins",
      title: "Plugins",
      description: "Connectable integrations and MCP packages extending AI capabilities.",
      count: plugins.length,
      icon: "plug",
    },
    {
      href: "/intelligence/software",
      title: "Software Intelligence",
      description: "Software-operation competence, API contracts, and verified workflows.",
      count: software.length,
      icon: "cpu",
    },
    {
      href: "/intelligence/domain",
      title: "Domain Intelligence",
      description: "Domain knowledge, patterns, lessons, and mistake prevention.",
      count: domain.length + lessons.length,
      icon: "globe",
    },
  ];

  const recent = [...memories, ...rules, ...skills, ...software, ...domain, ...lessons]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 8);

  return (
    <div className="page">
      <PageHeader
        title="Intelligence"
        subtitle="Shared memory, governed rules, reusable skills, and domain learning accessible to every authorized AI."
      >
        <Link href="/ai" className="btn btn-primary btn-sm">
          AI Center
        </Link>
      </PageHeader>
      <SectionTabs tabs={INTELLIGENCE_TABS} ariaLabel="Intelligence sections" />

      <div className="ws-grid-3" style={{ marginBottom: 20 }}>
        {sections.map((s) => (
          <Link key={s.href} href={s.href} className="ws-kpi" style={{ textDecoration: "none", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 13.5, color: "var(--text)" }}>
                <Icon name={s.icon} size={15} />
                {s.title}
              </span>
              <strong className="mono" style={{ fontSize: 14, color: "var(--text)" }}>
                {s.count}
              </strong>
            </div>
            <p style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: 0 }}>{s.description}</p>
          </Link>
        ))}
      </div>

      <section className="ws-card">
        <div className="ws-card-head">
          <h2 className="ws-card-title">Recent intelligence updates</h2>
          <Link href="/memory" className="btn btn-secondary btn-sm">View all memory</Link>
        </div>
        {recent.length === 0 ? (
          <div style={{ padding: "24px 0", textAlign: "center" }}>
            <p style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 12 }}>
              No intelligence records have been synced to UNRIFT Cloud yet.
            </p>
            <Link href="/devices" className="btn btn-primary btn-sm">Connect UNRIFT Desktop</Link>
          </div>
        ) : (
          <div className="inbox-list">
            {recent.map((item) => (
              <div key={item.id} className="inbox-row">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="ws-pill">{item.kind}</span>
                    <span className="ws-pill">{item.verification}</span>
                    <span className="inbox-row-title">{item.title}</span>
                  </div>
                  <div className="inbox-row-desc">
                    Source: {item.provenance || "workspace"} · Scope: {item.scope}
                  </div>
                </div>
                <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                  {new Date(item.updatedAt).toLocaleDateString([], { month: "short", day: "numeric" })}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
