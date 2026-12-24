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

const KIND_LABEL: Record<string, string> = {
  memory: "Memory",
  preference: "Preference",
  decision: "Decision",
  rule: "Rule",
  skill: "Skill",
  software: "Software",
  domain: "Domain",
  lesson: "Lesson",
  mistake: "Mistake",
  solution: "Solution",
};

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
      description: "Facts, preferences, and verified context",
      count: memories.length,
      icon: "sparkles",
    },
    {
      href: "/rules",
      title: "Rules",
      description: "Guidelines enforced across assistants",
      count: rules.length,
      icon: "shield",
    },
    {
      href: "/skills",
      title: "Skills",
      description: "Reusable procedures and playbooks",
      count: skills.length,
      icon: "layers",
    },
    {
      href: "/plugins",
      title: "Plugins",
      description: "Integrations and tool packages",
      count: plugins.length,
      icon: "plug",
    },
    {
      href: "/intelligence/software",
      title: "Software",
      description: "Software workflows and API contracts",
      count: software.length,
      icon: "cpu",
    },
    {
      href: "/intelligence/domain",
      title: "Domain",
      description: "Patterns, lessons, and prevention",
      count: domain.length + lessons.length,
      icon: "globe",
    },
  ];

  const recent = [...memories, ...rules, ...skills, ...software, ...domain, ...lessons]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 10);

  return (
    <>
      <PageHeader title="Intelligence">
        <Link href="/ai" className="btn btn-secondary btn-sm">
          AI Center
        </Link>
      </PageHeader>
      <div className="page-body">
        <SectionTabs tabs={INTELLIGENCE_TABS} ariaLabel="Intelligence sections" />

        <div className="intel-grid">
          {sections.map((section) => (
            <Link key={section.href} href={section.href} className="intel-tile">
              <span className="intel-tile-icon" aria-hidden="true">
                <Icon name={section.icon} size={16} />
              </span>
              <span className="intel-tile-copy">
                <span className="intel-tile-title">{section.title}</span>
                <span className="intel-tile-desc">{section.description}</span>
              </span>
              <span className="intel-tile-count">{section.count}</span>
            </Link>
          ))}
        </div>

        <section className="intel-recent">
          <div className="intel-recent-head">
            <h2>Recent updates</h2>
            <Link href="/memory" className="intel-recent-link">
              View memory
            </Link>
          </div>
          {recent.length === 0 ? (
            <p className="intel-empty">No intelligence records yet.</p>
          ) : (
            <div className="intel-list">
              {recent.map((item) => (
                <div key={item.id} className="intel-row">
                  <div className="intel-row-copy">
                    <div className="intel-row-title">{item.title}</div>
                    <div className="intel-row-meta">
                      {KIND_LABEL[item.kind] ?? item.kind}
                      {item.scope === "project" ? " · Project" : ""}
                    </div>
                  </div>
                  <time className="intel-row-date" dateTime={item.updatedAt}>
                    {new Date(item.updatedAt).toLocaleDateString("en-GB", { month: "short", day: "numeric" })}
                  </time>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
