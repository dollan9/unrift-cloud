"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";
import { LibraryIcon } from "./LibraryIcon";

export function LibraryItem({
  id,
  title,
  description,
  iconSlug,
  expanded,
  onToggle,
  detailHref,
  action,
  preview,
}: {
  id: string;
  title: string;
  description: string;
  iconSlug: string;
  expanded: boolean;
  onToggle: () => void;
  detailHref: string;
  action?: ReactNode;
  preview?: ReactNode;
}) {
  return (
    <article className="lib-entry" data-expanded={expanded} data-id={id}>
      <div className="lib-entry-row">
        <button
          type="button"
          className="lib-entry-main"
          aria-expanded={expanded}
          onClick={onToggle}
        >
          <LibraryIcon slug={iconSlug} name={title} />
          <span className="lib-entry-copy">
            <span className="lib-entry-title">{title}</span>
            <span className="lib-entry-desc">{description}</span>
          </span>
        </button>
        <div className="lib-entry-side">
          {action}
          <Link href={detailHref} className="lib-entry-more">
            More
          </Link>
        </div>
      </div>
      <div className="lib-entry-expand" aria-hidden={!expanded}>
        <div className="lib-entry-expand-inner">
          {preview}
          <div className="lib-entry-expand-actions">
            <Link href={detailHref} className="btn btn-secondary btn-sm">
              Open details <Icon name="chevron-right" size={13} />
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
