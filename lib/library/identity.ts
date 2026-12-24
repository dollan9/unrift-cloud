/** Visual identity for Skills and Plugins. Does not change canonical records. */

export interface LibraryIdentity {
  slug: string;
  category: string;
  kind: "brand" | "unrift" | "category";
}

const RULES: Array<{ test: RegExp; slug: string; category: string; kind?: LibraryIdentity["kind"] }> = [
  { test: /\bunrift\b/i, slug: "unrift", category: "UNRIFT Core", kind: "unrift" },
  { test: /\bunity\b/i, slug: "unity", category: "Game Development" },
  { test: /\bblender\b/i, slug: "blender", category: "Design and Creative" },
  { test: /\brust\b|rust-analyzer|cargo\b/i, slug: "rust", category: "Development" },
  { test: /davinci|resolve studio|\bresolve\b/i, slug: "davinciresolve", category: "Design and Creative" },
  { test: /\bgithub\b/i, slug: "github", category: "Development" },
  { test: /\bgitlab\b/i, slug: "gitlab", category: "Development" },
  { test: /\bfigma\b/i, slug: "figma", category: "Design and Creative" },
  { test: /\bplaywright\b|browser automation|devtools/i, slug: "googlechrome", category: "Development" },
  { test: /\bcursor\b/i, slug: "cursor", category: "Development" },
  { test: /claude|anthropic/i, slug: "anthropic", category: "Development" },
  { test: /\bcodex\b|openai/i, slug: "openai", category: "Development" },
  { test: /\bdocker\b/i, slug: "docker", category: "Infrastructure" },
  { test: /postgres|postgresql/i, slug: "postgresql", category: "Infrastructure" },
  { test: /\bvercel\b/i, slug: "vercel", category: "Infrastructure" },
  { test: /\blinear\b/i, slug: "linear", category: "Productivity" },
  { test: /\bnotion\b/i, slug: "notion", category: "Productivity" },
  { test: /\bslack\b/i, slug: "slack", category: "Productivity" },
  { test: /\bpython\b/i, slug: "python", category: "Development" },
  { test: /typescript|javascript|\bnode\.?js\b/i, slug: "typescript", category: "Development" },
  { test: /\breact\b/i, slug: "react", category: "Development" },
  { test: /\bnext\.?js\b/i, slug: "nextdotjs", category: "Development" },
  { test: /\bgodot\b/i, slug: "godotengine", category: "Game Development" },
  { test: /\bunreal\b/i, slug: "unrealengine", category: "Game Development" },
  { test: /\broblox\b/i, slug: "roblox", category: "Game Development" },
  { test: /\bffmpeg\b/i, slug: "ffmpeg", category: "Design and Creative" },
];

const CATEGORY_FALLBACK: Array<{ test: RegExp; category: string; slug: string }> = [
  { test: /game/i, category: "Game Development", slug: "category-game" },
  { test: /design|creative|video|audio|3d/i, category: "Design and Creative", slug: "category-creative" },
  { test: /infra|deploy|cloud|ops/i, category: "Infrastructure", slug: "category-infra" },
  { test: /research|intel/i, category: "Research", slug: "category-research" },
  { test: /productiv|writing|docs/i, category: "Productivity", slug: "category-productivity" },
  { test: /develop|engineer|code|mcp|cli/i, category: "Development", slug: "category-dev" },
];

function haystack(parts: Array<string | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function resolveLibraryIdentity(input: {
  title: string;
  slug?: string | null;
  category?: string | null;
  publisher?: string | null;
  tags?: string[];
  sourceUrl?: string | null;
}): LibraryIdentity {
  const text = haystack([
    input.title,
    input.slug,
    input.category,
    input.publisher,
    input.sourceUrl,
    ...(input.tags ?? []),
  ]);

  for (const rule of RULES) {
    if (rule.test.test(text)) {
      return {
        slug: rule.slug,
        category: input.category?.trim() || rule.category,
        kind: rule.kind ?? "brand",
      };
    }
  }

  const existing = input.category?.trim();
  if (existing && existing.toLowerCase() !== "general") {
    return { slug: `category-${existing.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, category: existing, kind: "category" };
  }

  for (const fallback of CATEGORY_FALLBACK) {
    if (fallback.test.test(text)) {
      return { slug: fallback.slug, category: fallback.category, kind: "category" };
    }
  }

  return { slug: "category-custom", category: existing || "Custom", kind: "category" };
}

export function oneLineDescription(text: string, max = 88): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const sentence = cleaned.split(/(?<=[.!?])\s+/)[0] ?? cleaned;
  if (sentence.length <= max) return sentence.replace(/[.]$/, "");
  return `${sentence.slice(0, max - 1).trimEnd()}…`;
}
