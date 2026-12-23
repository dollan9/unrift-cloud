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
export async function GET(
  _request: Request,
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
    return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "public, max-age=86400" } });
  }

  // Ensure dark-colored logos (e.g. GitHub #181717, Vercel #000000) sit visibly inside a crisp badge
  const fill = `#${match.hex}`;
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
