import { NextResponse } from "next/server";
import * as simpleIcons from "simple-icons";

export const runtime = "nodejs";

type SimpleIconItem = { title: string; slug: string; hex: string; path: string };

const g = globalThis as typeof globalThis & {
  __unriftBrandIndex?: Map<string, SimpleIconItem>;
};

const ALIAS_MAP: Record<string, string> = {
  "google-drive": "googledrive",
  "google-calendar": "googlecalendar",
  "google-sheets": "googlesheets",
  "google-docs": "googledocs",
  "google-analytics": "googleanalytics",
  "google-cloud": "googlecloud",
  "microsoft-teams": "microsoftteams",
  "microsoft-outlook": "microsoftoutlook",
  "aws": "amazonaws",
  "postgres": "postgresql",
  "twitter": "x",
  "x": "x",
};

function getBrandIndex(): Map<string, SimpleIconItem> {
  if (g.__unriftBrandIndex) return g.__unriftBrandIndex;
  const map = new Map<string, SimpleIconItem>();
  for (const val of Object.values(simpleIcons)) {
    if (val && typeof val === "object" && "slug" in val && "path" in val && "hex" in val) {
      const item = val as SimpleIconItem;
      map.set(item.slug.toLowerCase(), item);
      map.set(item.title.toLowerCase().replace(/[^a-z0-9]+/g, ""), item);
    }
  }
  g.__unriftBrandIndex = map;
  return map;
}

/**
 * Dynamically serves authentic brand SVG icons from the server-side simple-icons registry
 * without inflating the browser JS bundle.
 */
function isDarkHex(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 140;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const raw = decodeURIComponent(slug).replace(/\.svg$/i, "").toLowerCase().trim();
  const candidates = [
    ALIAS_MAP[raw],
    raw,
    raw.replace(/[^a-z0-9]/g, ""),
    raw.split(".")[0],
    raw.split("/").pop(),
    raw.replace(/-mcp$/, "").replace(/^mcp-/, "").replace(/[^a-z0-9]/g, ""),
  ].filter((c): c is string => Boolean(c));

  const index = getBrandIndex();
  let match: SimpleIconItem | undefined;
  for (const c of candidates) {
    match = index.get(c);
    if (match) break;
  }

  if (!match) {
    const clean = raw.replace(/[^a-z0-9._-]/g, "");
    const parts = clean.split(/[._/-]+/).filter(Boolean);
    const initials = (
      parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") ||
      clean.slice(0, 2).toUpperCase() ||
      "UN"
    ).slice(0, 2);
    let hash = 0;
    for (let i = 0; i < clean.length; i++) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
    const hue = 195 + (hash % 45);
    const monogramSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" role="img" aria-label="${initials}"><rect width="36" height="36" rx="8" fill="hsl(${hue} 48% 24%)"/><text x="18" y="22.5" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="13" font-weight="700" fill="#f8fafc">${initials}</text></svg>`;
    return new NextResponse(monogramSvg, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const tone = new URL(request.url).searchParams.get("tone");
  const fill = tone === "light" && isDarkHex(match.hex) ? "#F5F5F5" : `#${match.hex}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${fill}" role="img" aria-label="${match.title}"><path d="${match.path}"/></svg>`;
  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=604800, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
