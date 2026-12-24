"use client";

import { useEffect, useState } from "react";

const LOCAL_BRAND_SLUGS = new Set([
  "github",
  "gmail",
  "google-drive",
  "google-calendar",
  "google-sheets",
  "google-docs",
  "google",
  "xai",
  "linear",
  "notion",
  "slack",
  "vercel",
  "supabase",
  "youtube",
  "cloudflare",
  "discord",
  "figma",
  "stripe",
  "jira",
  "hubspot",
  "openai",
  "anthropic",
  "twilio",
  "sendgrid",
  "airtable",
  "dropbox",
  "asana",
  "trello",
  "shopify",
  "gitlab",
  "bitbucket",
  "sentry",
  "datadog",
  "posthog",
  "resend",
  "postgres",
  "redis",
  "docker",
]);

function hashHue(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h % 360;
}

export function AppLogo({
  slug,
  name,
  logoUrl,
  size = 36,
}: {
  slug: string;
  name: string;
  logoUrl?: string | null;
  size?: number;
}) {
  const cleanSlug = slug.toLowerCase().trim();
  const baseSlug = cleanSlug.replace(/[-_](mcp|api)$/, "").split(".")[0] ?? cleanSlug;
  const localSrc = LOCAL_BRAND_SLUGS.has(cleanSlug)
    ? `/brands/${cleanSlug}.svg`
    : LOCAL_BRAND_SLUGS.has(baseSlug)
      ? `/brands/${baseSlug}.svg`
      : null;

  const candidates = Array.from(
    new Set(
      [
        `/api/connect/logo/${encodeURIComponent(cleanSlug)}?v=3&tone=light`,
        localSrc,
        logoUrl && (logoUrl.startsWith("https://") || logoUrl.startsWith("/")) ? logoUrl : null,
      ].filter((x): x is string => Boolean(x)),
    ),
  );

  const [idx, setIdx] = useState(0);
  useEffect(() => {
    setIdx(0);
  }, [slug, logoUrl]);

  const currentSrc = candidates[idx];
  const innerSize = Math.round(size * 0.62);

  if (!currentSrc) {
    const hue = hashHue(slug);
    const initials = name
      .split(/[\s._/-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || name.slice(0, 2).toUpperCase();
    return (
      <span
        className="app-logo-box app-logo-fallback"
        style={{
          width: size,
          height: size,
          fontSize: Math.max(11, Math.round(size * 0.34)),
          background: `hsl(${hue} 45% 24%)`,
          color: "#f8fafc",
        }}
        aria-hidden="true"
      >
        {initials}
      </span>
    );
  }

  return (
    <span
      className="app-logo-box"
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={currentSrc}
        alt={`${name} logo`}
        width={innerSize}
        height={innerSize}
        loading="lazy"
        decoding="async"
        style={{ width: innerSize, height: innerSize, objectFit: "contain" }}
        onError={() => setIdx((n) => n + 1)}
      />
    </span>
  );
}
