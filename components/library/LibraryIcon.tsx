"use client";

import { useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { LogoMark } from "@/components/shell/Logo";

const CATEGORY_ICONS: Record<string, IconName> = {
  "category-game": "layers",
  "category-creative": "sparkles",
  "category-infra": "server",
  "category-research": "search",
  "category-productivity": "check",
  "category-dev": "layers",
  "category-custom": "plug",
};

export function LibraryIcon({
  slug,
  name,
  size = 40,
}: {
  slug: string;
  name: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const inner = Math.round(size * 0.58);

  if (slug === "unrift") {
    return (
      <span className="lib-icon lib-icon-unrift" style={{ width: size, height: size }} aria-hidden="true">
        <LogoMark size={Math.round(size * 0.7)} />
      </span>
    );
  }

  if (slug.startsWith("category-") || failed) {
    const icon = CATEGORY_ICONS[slug] ?? "layers";
    return (
      <span className="lib-icon" style={{ width: size, height: size }} aria-hidden="true" title={name}>
        <Icon name={icon} size={Math.round(size * 0.42)} />
      </span>
    );
  }

  return (
    <span className="lib-icon" style={{ width: size, height: size }} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/connect/logo/${encodeURIComponent(slug)}?v=3&tone=light`}
        alt=""
        width={inner}
        height={inner}
        onError={() => setFailed(true)}
      />
    </span>
  );
}
