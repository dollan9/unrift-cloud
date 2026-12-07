"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { useToast } from "./Toast";

export function CopyButton({
  value,
  label,
  className = "icon-button",
  size = 14,
  title,
}: {
  value: string;
  label: string;
  className?: string;
  size?: number;
  title?: string;
}) {
  const notify = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      notify({ kind: "success", title: "Copied to clipboard", message: label });
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1400);
    } catch {
      notify({
        kind: "error",
        title: "Clipboard unavailable",
        message: "Select the value and copy it manually.",
      });
    }
  }

  return (
    <button
      type="button"
      className={className}
      onClick={copy}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      title={title ?? `Copy ${label}`}
    >
      <Icon name={copied ? "check" : "copy"} size={size} />
    </button>
  );
}
