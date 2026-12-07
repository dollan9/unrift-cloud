import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  File,
  Folder,
  History,
  House,
  Info,
  KeyRound,
  Laptop,
  Link,
  Lock,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  TriangleAlert,
  User,
  X,
  type LucideIcon,
} from "lucide-react";
import type { SVGProps } from "react";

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
  | "sort"
  | "arrow-up"
  | "arrow-down"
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
  | "circle-check"
  | "help";

const ICONS: Record<IconName, LucideIcon> = {
  home: House,
  storage: Database,
  settings: SlidersHorizontal,
  sun: Sun,
  moon: Moon,
  monitor: Monitor,
  menu: Menu,
  close: X,
  "chevron-left": ChevronLeft,
  "chevron-right": ChevronRight,
  "chevron-down": ChevronDown,
  sort: ArrowUpDown,
  "arrow-up": ArrowUp,
  "arrow-down": ArrowDown,
  check: Check,
  alert: TriangleAlert,
  copy: Copy,
  download: Download,
  folder: Folder,
  file: File,
  search: Search,
  refresh: RefreshCw,
  shield: ShieldCheck,
  clock: Clock,
  "arrow-up-right": ArrowUpRight,
  plug: Plug,
  logout: LogOut,
  plus: Plus,
  key: KeyRound,
  lock: Lock,
  devices: Laptop,
  calendar: Calendar,
  restore: History,
  external: ExternalLink,
  info: Info,
  "x-circle": CircleX,
  activity: Activity,
  server: Server,
  user: User,
  link: Link,
  "circle-check": CircleCheck,
  help: CircleHelp,
};

export function Icon({
  name,
  size = 16,
  strokeWidth = 1.5,
  className,
  ...rest
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
} & Omit<SVGProps<SVGSVGElement>, "name">) {
  const Glyph = ICONS[name];
  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      absoluteStrokeWidth
      aria-hidden="true"
      className={className}
      {...rest}
    />
  );
}
