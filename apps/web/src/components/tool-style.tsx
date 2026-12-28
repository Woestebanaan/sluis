/**
 * How each tool draws its own work items, so a card reads like the tool it came from:
 * Azure Boards' colored type icons and state dots, and Jira's square type icons and
 * status lozenges.
 */
import { byTool, type ItemStatus, type Kind, type Source, type WorkItem } from "@planner/core";
import { cn } from "cn";
import {
  Bookmark,
  BookOpen,
  Bug,
  Check,
  Circle,
  ClipboardCheck,
  ClipboardList,
  Copy,
  Crown,
  FlaskConical,
  Layers,
  List,
  Trophy,
  Zap,
  type LucideIcon,
} from "lucide-react";

export interface TypeStyle {
  color: string;
  icon: LucideIcon;
  /** Jira's symbols are filled shapes; the rest are outlines. */
  filled?: boolean;
}

/**
 * Azure Boards' own colors and icons, as `_apis/wit/workitemtypes` returns them for the
 * Agile and Basic processes (checked on my test organization, 2026-11-08). The Basic process's
 * Issue sits where Agile's User Story does.
 */
const ADO_TYPES: Record<string, TypeStyle> = {
  Epic: { color: "#E06C00", icon: Crown },
  Feature: { color: "#773B93", icon: Trophy },
  "User Story": { color: "#0098C7", icon: BookOpen },
  "Product Backlog Item": { color: "#0098C7", icon: List },
  Requirement: { color: "#0098C7", icon: List },
  Issue: { color: "#339947", icon: ClipboardList },
  Bug: { color: "#CC293D", icon: Bug },
  Task: { color: "#A4880A", icon: ClipboardCheck },
  "Test Case": { color: "#004B50", icon: FlaskConical },
};

const ADO_KINDS: Record<Kind, TypeStyle> = {
  epic: ADO_TYPES.Epic!,
  feature: ADO_TYPES.Feature!,
  story: ADO_TYPES["User Story"]!,
  task: ADO_TYPES.Task!,
  bug: ADO_TYPES.Bug!,
};

/** Jira's standard issue types: a white symbol on a colored square. */
const JIRA_TYPES: Record<string, TypeStyle> = {
  Epic: { color: "#904EE2", icon: Zap, filled: true },
  Story: { color: "#63BA3C", icon: Bookmark, filled: true },
  Task: { color: "#4BADE8", icon: Check },
  Bug: { color: "#E5493A", icon: Circle, filled: true },
  Subtask: { color: "#4BADE8", icon: Copy },
  "Sub-task": { color: "#4BADE8", icon: Copy },
};

const JIRA_KINDS: Record<Kind, TypeStyle> = {
  epic: JIRA_TYPES.Epic!,
  feature: { color: "#904EE2", icon: Layers },
  story: JIRA_TYPES.Story!,
  task: JIRA_TYPES.Subtask!,
  bug: JIRA_TYPES.Bug!,
};

/**
 * The two ways a tool's items are drawn: Jira's flat card, with a square type icon and a lozenge
 * for its status, and Azure Boards' card with its type's color down the edge and a dot for its state.
 */
export type ToolLook = "flat" | "edged";

/**
 * How each tool's items look: the web's one list of tools (PLAN.md M40, part 3). What a tool is
 * otherwise is its description in core (`packages/core/src/tools`).
 */
interface ToolStyle {
  look: ToolLook;
  /** The dot that stands for the tool, where its items are beside another's. */
  dot: string;
  /** Its types by their names in the tool, and by kind for a type it doesn't know. */
  types: Record<string, TypeStyle>;
  kinds: Record<Kind, TypeStyle>;
}

const TOOL_STYLES: Record<Source, ToolStyle> = {
  jira: { look: "flat", dot: "bg-blue-500", types: JIRA_TYPES, kinds: JIRA_KINDS },
  "azure-devops": { look: "edged", dot: "bg-teal-500", types: ADO_TYPES, kinds: ADO_KINDS },
  // GitHub's items borrow the flat look and Jira's icons by kind until its own look is settled with its reader (PLAN.md M34, docs/notes/tool-styles.md).
  github: { look: "flat", dot: "bg-violet-500", types: {}, kinds: JIRA_KINDS },
};

export const TOOL_LOOK: Record<Source, ToolLook> = byTool((_, name) => TOOL_STYLES[name].look);
export const SOURCE_DOT: Record<Source, string> = byTool((_, name) => TOOL_STYLES[name].dot);

/** The tool's style for a type, by its name in the tool, or by kind for a type it doesn't know. */
function typeStyle(system: Source, type: string, kind: Kind): TypeStyle {
  const styles = TOOL_STYLES[system];
  return styles.types[type] ?? styles.kinds[kind];
}

export const itemTypeStyle = (item: WorkItem): TypeStyle => typeStyle(item.source.system, item.source.type, item.kind);

export function TypeIcon({ system, type, kind, className }: { system: Source; type: string; kind: Kind; className?: string }) {
  const style = typeStyle(system, type, kind);
  const Icon = style.icon;
  if (TOOL_LOOK[system] === "flat") {
    return (
      <span
        aria-hidden
        className={cn("inline-flex size-4 shrink-0 items-center justify-center rounded-[3px]", className)}
        style={{ backgroundColor: style.color }}
      >
        <Icon className={cn("text-white", style.filled ? "size-2 fill-white" : "size-2.5")} strokeWidth={style.filled ? 2 : 3.5} />
      </span>
    );
  }
  return <Icon aria-hidden className={cn("size-3.5 shrink-0", className)} style={{ color: style.color }} />;
}

export const ItemTypeIcon = ({ item, className }: { item: WorkItem; className?: string }) => (
  <TypeIcon system={item.source.system} type={item.source.type} kind={item.kind} className={className} />
);

/** Azure Boards' state dots, by state category. */
const ADO_STATE_COLOR: Record<ItemStatus, string> = {
  todo: "#B2B2B2",
  in_progress: "#007ACC",
  done: "#339933",
  removed: "#FFFFFF",
};

/** Jira's status lozenges: grey, blue and green by status category. */
const JIRA_LOZENGE: Record<ItemStatus, string> = {
  todo: "bg-[#DFE1E6] text-[#44546F] dark:bg-[#2C333A] dark:text-[#9FADBC]",
  in_progress: "bg-[#CCE0FF] text-[#0055CC] dark:bg-[#09326C] dark:text-[#85B8FF]",
  done: "bg-[#BAF3DB] text-[#216E4E] dark:bg-[#164B35] dark:text-[#7EE2B8]",
  removed: "bg-[#DFE1E6] text-[#44546F] line-through dark:bg-[#2C333A] dark:text-[#9FADBC]",
};

/** The item's state the way its tool shows it. */
export function StateBadge({ item, className }: { item: WorkItem; className?: string }) {
  if (TOOL_LOOK[item.source.system] === "flat") {
    return (
      <span className={cn("max-w-32 truncate rounded-[3px] px-1 text-[11px] leading-4 font-bold tracking-wide uppercase", JIRA_LOZENGE[item.status], className)}>
        {item.source.state}
      </span>
    );
  }
  return (
    <span className={cn("flex max-w-32 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium text-foreground", className)}>
      <span
        aria-hidden
        className={cn("size-2 shrink-0 rounded-full", item.status === "removed" && "border border-muted-foreground")}
        style={{ backgroundColor: ADO_STATE_COLOR[item.status] }}
      />
      <span className="truncate">{item.source.state}</span>
    </span>
  );
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
