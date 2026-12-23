import {
  Activity,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Brain,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock,
  Code2,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  File,
  FileText,
  Folder,
  FolderKanban,
  GitBranch,
  Globe,
  HardDrive,
  Hash,
  History,
  House,
  Info,
  KeyRound,
  Laptop,
  Layers,
  LayoutGrid,
  Link,
  List,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  Network,
  PanelLeft,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Table2,
  Trash2,
  TriangleAlert,
  User,
  Workflow,
  X,
  Zap,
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
  | "file-text"
  | "search"
  | "refresh"
  | "shield"
  | "shield-plain"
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
  | "help"
  | "projects"
  | "tasks"
  | "roadmap"
  | "knowledge"
  | "channels"
  | "ai"
  | "brain"
  | "sparkles"
  | "cpu"
  | "globe"
  | "universe"
  | "automations"
  | "analytics"
  | "code"
  | "drive"
  | "audit"
  | "bell"
  | "sidebar"
  | "star"
  | "pin"
  | "hash"
  | "archive"
  | "trash"
  | "git"
  | "board"
  | "table"
  | "list"
  | "layers"
  | "zap";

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
  "file-text": FileText,
  search: Search,
  refresh: RefreshCw,
  shield: ShieldCheck,
  "shield-plain": Shield,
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
  projects: FolderKanban,
  tasks: CheckSquare,
  roadmap: Workflow,
  knowledge: BookOpen,
  channels: MessageSquare,
  ai: Bot,
  brain: Brain,
  sparkles: Sparkles,
  cpu: Cpu,
  globe: Globe,
  universe: Network,
  automations: Zap,
  analytics: BarChart3,
  code: Code2,
  drive: HardDrive,
  audit: ScrollText,
  bell: Bell,
  sidebar: PanelLeft,
  star: Star,
  pin: Pin,
  hash: Hash,
  archive: Archive,
  trash: Trash2,
  git: GitBranch,
  board: LayoutGrid,
  table: Table2,
  list: List,
  layers: Layers,
  zap: Zap,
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
