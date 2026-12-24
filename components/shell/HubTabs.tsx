import type { SectionTab } from "./SectionTabs";

export const TASKS_TABS: SectionTab[] = [
  { href: "/tasks", label: "Tasks & Issues", icon: "tasks", exact: true },
  { href: "/roadmaps", label: "Roadmaps", icon: "roadmap" },
];

export const KNOWLEDGE_TABS: SectionTab[] = [
  { href: "/knowledge", label: "Documents", icon: "knowledge", exact: true },
  { href: "/databases", label: "Databases", icon: "table" },
  { href: "/files", label: "Files & Artifacts", icon: "file-text" },
];

export const INTELLIGENCE_TABS: SectionTab[] = [
  { href: "/intelligence", label: "Overview", icon: "brain", exact: true },
  { href: "/memory", label: "Memory", icon: "sparkles" },
  { href: "/rules", label: "Rules", icon: "shield" },
  { href: "/skills", label: "Skills", icon: "layers" },
  { href: "/plugins", label: "Plugins", icon: "plug" },
  { href: "/intelligence/software", label: "Software Intel", icon: "cpu" },
  { href: "/intelligence/domain", label: "Domain Intel", icon: "globe" },
];

export const AI_TABS: SectionTab[] = [
  { href: "/agents", label: "Agents", icon: "cpu" },
  { href: "/ai", label: "AI Center", icon: "ai", exact: true },
  { href: "/connections", label: "Connections", icon: "plug" },
];

export const ANALYTICS_TABS: SectionTab[] = [
  { href: "/analytics/projects", label: "Projects", icon: "analytics" },
  { href: "/analytics/ai", label: "AI Activity", icon: "activity" },
  { href: "/analytics/social", label: "YouTube & Social", icon: "external" },
];
