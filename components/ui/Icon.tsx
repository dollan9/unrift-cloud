import type { ReactNode, SVGProps } from "react";

export type IconName =
  | "home"
  | "storage"
  | "settings"
  | "sun"
  | "moon"
  | "monitor"
  | "menu"
  | "close"
  | "chevron-left"
  | "chevron-right"
  | "chevron-down"
  | "check"
  | "alert"
  | "copy"
  | "download"
  | "folder"
  | "file"
  | "search"
  | "refresh"
  | "shield"
  | "clock"
  | "arrow-up-right"
  | "plug"
  | "logout"
  | "plus"
  | "key"
  | "lock"
  | "devices"
  | "calendar"
  | "restore"
  | "external"
  | "info"
  | "x-circle"
  | "activity"
  | "server"
  | "user"
  | "link"
  | "circle-check";

const PATHS: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="M3 10.7 12 3.5l9 7.2" />
      <path d="M5.5 9.4V20h13V9.4" />
    </>
  ),
  storage: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="2.8" />
      <path d="M5 6v6c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8V6" />
      <path d="M5 12v6c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-6" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h9" />
      <path d="M18 7h2" />
      <circle cx="15.5" cy="7" r="2.1" />
      <path d="M4 17h4" />
      <path d="M13 17h7" />
      <circle cx="10.5" cy="17" r="2.1" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="3.8" />
      <path d="M12 2.5v2M12 19.5v2M4.4 4.4l1.4 1.4M18.2 18.2l1.4 1.4M2.5 12h2M19.5 12h2M4.4 19.6l1.4-1.4M18.2 5.8l1.4-1.4" />
    </>
  ),
  moon: <path d="M20 14.3A8.3 8.3 0 0 1 9.7 4a8.4 8.4 0 1 0 10.3 10.3Z" />,
  monitor: (
    <>
      <rect x="3" y="4" width="18" height="12.5" rx="2" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  "chevron-left": <path d="m14.5 6-6 6 6 6" />,
  "chevron-right": <path d="m9.5 6 6 6-6 6" />,
  "chevron-down": <path d="m6 9.5 6 6 6-6" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  alert: (
    <>
      <path d="M10.3 4.1a2 2 0 0 1 3.4 0l7.4 12.7A2 2 0 0 1 19.4 20H4.6a2 2 0 0 1-1.7-3.2Z" />
      <path d="M12 9v4.5" />
      <path d="M12 17h.01" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" />
    </>
  ),
  download: <path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 20.5h15" />,
  folder: (
    <path d="M3.5 6.8A1.8 1.8 0 0 1 5.3 5h4.2l2 2.2h7.2a1.8 1.8 0 0 1 1.8 1.8v8.2a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8Z" />
  ),
  file: (
    <>
      <path d="M13 3.5H6.8A1.8 1.8 0 0 0 5 5.3v13.4a1.8 1.8 0 0 0 1.8 1.8h10.4a1.8 1.8 0 0 0 1.8-1.8V8.5Z" />
      <path d="M13 3.5v5h5" />
    </>
  ),
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="m15.5 15.5 4.3 4.3" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 5.5v5h-5" />
      <path d="M19.3 10.5a7.5 7.5 0 1 0 .5 4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 5 6v5.4c0 4.2 2.9 7.6 7 9.4 4.1-1.8 7-5.2 7-9.4V6Z" />
      <path d="m8.8 11.8 2.2 2.2 4.4-4.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 7.5V12l3 1.8" />
    </>
  ),
  "arrow-up-right": <path d="M7 17 17 7M8.5 7H17v8.5" />,
  plug: (
    <>
      <path d="M9 3.5v4M15 3.5v4" />
      <path d="M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0Z" />
      <path d="M12 16v4.5" />
    </>
  ),
  logout: (
    <>
      <path d="M9 4.5H5.8a1.8 1.8 0 0 0-1.8 1.8v11.4a1.8 1.8 0 0 0 1.8 1.8H9" />
      <path d="M15 8.5 18.5 12 15 15.5M10 12h8.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  key: (
    <>
      <circle cx="8" cy="15.8" r="3.7" />
      <path d="m10.7 13.1 8.3-8.3M16 5.8l2.2 2.2M13.8 8l2.2 2.2" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="9.5" rx="2" />
      <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
    </>
  ),
  devices: (
    <>
      <rect x="2.8" y="5" width="12.4" height="9" rx="1.6" />
      <path d="M6.8 18.5h5M9 14v4.5" />
      <rect x="17" y="9.5" width="4.2" height="8.5" rx="1.2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 9.5h17M8 3v3.5M16 3v3.5" />
    </>
  ),
  restore: (
    <>
      <path d="M4.5 5.5v5h5" />
      <path d="M4.9 10.5A7.6 7.6 0 1 1 6 16.8" />
    </>
  ),
  external: <path d="M14 4.5h5.5V10M19 5 11 13M18 14v4.2a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 18.2V7.8A1.8 1.8 0 0 1 5.8 6H10" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  "x-circle": (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m9.2 9.2 5.6 5.6M14.8 9.2l-5.6 5.6" />
    </>
  ),
  activity: <path d="M3 12h3.5l2.2-6 4.2 12 2.4-6H21" />,
  server: (
    <>
      <rect x="3.5" y="4" width="17" height="6.5" rx="1.6" />
      <rect x="3.5" y="13.5" width="17" height="6.5" rx="1.6" />
      <path d="M7 7.2h.01M7 16.8h.01M10.5 7.2H12M10.5 16.8H12" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.2" r="4" />
      <path d="M4.5 20.2a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  link: (
    <>
      <path d="M10 13.5a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 1 0-5.7-5.7L11.3 6.5" />
      <path d="M14 10.5a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 1 0 5.7 5.7l1.3-1.3" />
    </>
  ),
  "circle-check": (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12.2 2.4 2.4 4.6-4.9" />
    </>
  ),
};

export function Icon({
  name,
  size = 16,
  strokeWidth = 1.6,
  className,
  ...rest
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
} & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
