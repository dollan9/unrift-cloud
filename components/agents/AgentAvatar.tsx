"use client";

import { useEffect, useState } from "react";
import { AppLogo } from "@/components/connect/AppLogo";
import { getAgentPlatform } from "@/lib/agents/providers";
import type { AgentPlatformId } from "@/lib/agents/types";

function hashHue(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return 190 + (h % 50); // Clean slate/teal/cobalt range — zero violet/lavender
}

export function AgentAvatar({
  name,
  agentId,
  platformId,
  avatarUrl,
  size = 42,
  showProviderBadge = true,
}: {
  name: string;
  agentId: string;
  platformId: AgentPlatformId | string;
  avatarUrl?: string | null;
  size?: number;
  showProviderBadge?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => setImgFailed(false), [avatarUrl]);

  const platform = getAgentPlatform(platformId);
  const initials =
    name
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || name.slice(0, 2).toUpperCase() || "AG";

  const hue = hashHue(agentId || name);
  const badgeSize = Math.max(16, Math.round(size * 0.42));

  return (
    <span
      className="agt-avatar-wrap"
      style={{ width: size, height: size }}
      aria-label={`${name} (${platform.providerName})`}
    >
      {avatarUrl && !imgFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={`${name} avatar`}
          width={size}
          height={size}
          className="agt-avatar-img"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span
          className="agt-avatar-fallback"
          style={{
            background: `linear-gradient(145deg, hsl(${hue} 44% 26%), hsl(${hue} 52% 18%))`,
            fontSize: Math.max(12, Math.round(size * 0.36)),
          }}
        >
          {initials}
        </span>
      )}
      {showProviderBadge ? (
        <span
          className="agt-provider-badge"
          title={`${platform.providerName} · ${platform.label}`}
          style={{ width: badgeSize, height: badgeSize }}
        >
          <AppLogo slug={platform.logoSlug} name={platform.providerName} size={badgeSize} />
        </span>
      ) : null}
    </span>
  );
}
