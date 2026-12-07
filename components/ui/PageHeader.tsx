import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  children,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
        <h1 className="page-title">{title}</h1>
        {subtitle ? <div className="page-sub">{subtitle}</div> : null}
      </div>
      {children ? <div className="page-actions">{children}</div> : null}
    </header>
  );
}

export function EmptyState({
  icon = "info",
  title,
  text,
  action,
  compact = false,
}: {
  icon?: IconName;
  title: string;
  text?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty${compact ? " compact" : ""}`}>
      <div className="empty-icon">
        <Icon name={icon} size={compact ? 15 : 17} />
      </div>
      <div className="empty-title">{title}</div>
      {text ? <p className="empty-text">{text}</p> : null}
      {action}
    </div>
  );
}

export function StatusDot({ status }: { status: "connected" | "degraded" | "disconnected" }) {
  return (
    <span
      className={`dot ${status === "connected" ? "dot-success" : status === "degraded" ? "dot-warning" : "dot-muted"}`}
    />
  );
}
