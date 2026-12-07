import Link from "next/link";
import { Icon } from "@/components/ui/Icon";

export function LoadError({
  title,
  lead,
  message,
  retryHref,
}: {
  title: string;
  lead: string;
  message: string | null;
  retryHref: string;
}) {
  return (
    <div className="empty-state">
      <span className="empty-glyph">
        <Icon name="alert" size={18} />
      </span>
      <h2>{title}</h2>
      <p className="empty-lead">{lead}</p>
      {message ? <p className="meta">{message}</p> : null}
      <div className="empty-actions">
        <a href={retryHref} className="btn btn-primary">
          Try again
        </a>
        <Link href="/settings#connection" className="btn btn-ghost">
          Settings
        </Link>
      </div>
    </div>
  );
}
