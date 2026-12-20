/**
 * The menu on the left of every page, under the top bar: the graph, board, list and planning,
 * with the activity under them (with how many drafts wait for me), then the terminals (with how
 * many rang their bell; PLAN.md M31) and the memories (with how many of the chat agent's
 * changes to one want looking at; memories-page.tsx), as icons with their names in a tooltip;
 * at its bottom, Settings (settings-page.tsx), with how many skills the agent wrote want looking at
 * (PLAN.md M29). Filters carry over from view to view, and the selected item to every page,
 * so the details stay open. Each tooltip has the page's shortcut (Settings, Keyboard
 * shortcuts; command-menu.tsx listens for it). Clicking the page that's open leaves it for the
 * start page (start-page.tsx), as VS Code's empty window shows when nothing is open.
 */
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { isWaitingDraft, shortcutAria, shortcutWords, terminalsWantingMe, type ShortcutPage } from "@planner/core";
import { ChartGantt, History, List, Network, NotebookPen, Settings, SquareKanban, SquareTerminal, type LucideIcon } from "lucide-react";
import { useMemo, type MouseEvent, type ReactElement } from "react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCurrentQuery, useCurrentView } from "@/lib/current-view";
import { useFocusId } from "@/lib/details";
import { isMac } from "@/lib/keys";
import { pageOfView, usePageShortcuts } from "@/lib/page-shortcuts";
import { useAiOn, useDrafts, useMemories, useSkills, useTerminals, useTerminalsOn } from "@/lib/queries";
import { partSearch } from "@/lib/settings-sections";
import { rememberedTools, VIEW_LABELS, VIEW_TYPES, type ViewType } from "@/lib/view-spec";

const VIEW_ICONS: Record<ViewType, LucideIcon> = { graph: Network, board: SquareKanban, list: List, plan: ChartGantt };

/** One icon in the menu. `link` is the page's Link, with its icon. `stays`: a click on it while its page is open still follows the link. */
function MenuItem({ page, label, current, stays = false, link }: { page: ShortcutPage; label: string; current: boolean; stays?: boolean; link: ReactElement }) {
  const shortcut = usePageShortcuts()[page];
  const navigate = useNavigate();
  // The page that's open: a plain click leaves it, and the start page shows. With ⌘ or Ctrl the browser opens the link as ever.
  const leave = (event: MouseEvent) => {
    if (!current || stays || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigate({ to: "/" });
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          asChild
          variant={current ? "secondary" : "ghost"}
          size="icon"
          className={current ? undefined : "text-muted-foreground"}
          onClick={leave}
          aria-keyshortcuts={shortcut && shortcutAria(shortcut, isMac())}
        >
          {link}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">
        {label}
        {shortcut && ` (${shortcutWords(shortcut, isMac())})`}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A count on a menu icon, past 99 as "99+". Amber asks for attention, as on an item's details:
 * drafts waiting. Hidden from screen readers: the link's name says it.
 */
function MenuCount({ count, testId }: { count: number | undefined; testId: string }) {
  if (count === undefined || count === 0) return null;
  return (
    <span
      aria-hidden
      data-testid={testId}
      className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] leading-none font-medium text-white tabular-nums"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function NavMenu() {
  const current = useCurrentView();
  const query = useCurrentQuery();
  const pathname = useLocation().pathname;
  const focusId = useFocusId();
  const focus = useMemo<{ focus?: string }>(() => (focusId ? { focus: focusId } : {}), [focusId]);

  return (
    <nav aria-label="Menu" className="flex w-12 shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-2">
      {VIEW_TYPES.map((type) => {
        const Icon = VIEW_ICONS[type];
        return (
          <MenuItem
            key={type}
            page={pageOfView(type)}
            label={VIEW_LABELS[type]}
            current={current === type}
            link={
              <Link
                to="/views/$type"
                params={{ type }}
                // Filters and the selected item carry over. Everything else belongs to the view it was set on, which opens with it as I left it.
                search={{ ...rememberedTools(type), ...(Object.keys(query).length > 0 ? { query } : {}), ...focus }}
                aria-label={VIEW_LABELS[type]}
                aria-current={current === type ? "page" : undefined}
              >
                <Icon />
              </Link>
            }
          />
        );
      })}
      {/* Under planning, with the views: what changed in the work, and what waits for me. */}
      <ActivityItem focus={focus} current={pathname === "/activity"} />
      <Separator className="my-1 w-6!" />
      <TerminalsItem focus={focus} current={pathname === "/terminals"} />
      <MemoriesItem focus={focus} current={pathname === "/memories"} />
      {/* At the bottom. Install only while the browser offers it. */}
      <div className="mt-auto flex flex-col items-center gap-1">
        <SettingsItem current={pathname === "/settings"} />
      </div>
    </nav>
  );
}

/**
 * Settings, with how many of the chat agent's skills want looking at (PLAN.md M29): the ones that
 * wait for my click, and the ones saved while asking was off. With one it opens at Skills, under AI.
 * Without the selected item: Settings isn't about an item, so its details close. Back brings it back.
 */
function SettingsItem({ current }: { current: boolean }) {
  const waiting = useSkills({ enabled: useAiOn() }).data?.fromAgent.length;
  const label = !waiting ? "Settings" : `Settings: ${waiting} ${waiting === 1 ? "skill" : "skills"} from the agent ${waiting === 1 ? "wants" : "want"} looking at`;
  return (
    <MenuItem
      page="settings"
      label={label}
      current={current}
      // With skills waiting the click goes to them, also from another part of Settings.
      stays={Boolean(waiting)}
      link={
        <Link to="/settings" search={waiting ? partSearch("ai", "skills") : {}} aria-label={label} aria-current={current ? "page" : undefined} className="relative">
          <Settings />
          <MenuCount count={waiting} testId="settings-count" />
        </Link>
      }
    />
  );
}

/**
 * Terminals, with how many want me: the ones that rang their bell or ended since I looked at
 * them. Not there while terminals are off (PLAN.md M31). Live updates refresh the
 * list, so the count follows a bell.
 */
function TerminalsItem({ focus, current }: { focus: { focus?: string }; current: boolean }) {
  const on = useTerminalsOn().value;
  const wantMe = terminalsWantingMe(useTerminals().data?.terminals ?? []);
  if (!on) return null;
  const label = !wantMe ? "Terminals" : `Terminals: ${wantMe} ${wantMe === 1 ? "wants" : "want"} you`;
  return (
    <MenuItem
      page="terminals"
      label={label}
      current={current}
      link={
        <Link to="/terminals" search={focus} aria-label={label} aria-current={current ? "page" : undefined} className="relative">
          <SquareTerminal />
          <MenuCount count={wantMe} testId="terminals-count" />
        </Link>
      }
    />
  );
}

/**
 * Memories (PLAN.md M30), with how many of the chat agent's changes to one want looking at: the
 * ones it proposed that I haven't decided on, and the ones it saved while asking was off that I
 * haven't seen. Live updates refresh the memories, so it follows a proposal.
 */
function MemoriesItem({ focus, current }: { focus: { focus?: string }; current: boolean }) {
  const waiting = useMemories().data?.fromAgent.length;
  const label = !waiting ? "Memories" : `Memories: ${waiting} ${waiting === 1 ? "change" : "changes"} from the agent ${waiting === 1 ? "wants" : "want"} looking at`;
  return (
    <MenuItem
      page="memories"
      label={label}
      current={current}
      link={
        <Link to="/memories" search={focus} aria-label={label} aria-current={current ? "page" : undefined} className="relative">
          <NotebookPen />
          <MenuCount count={waiting} testId="memories-count" />
        </Link>
      }
    />
  );
}

/**
 * Activity, with how many drafts wait for me: open ones, and failed ones that want a Try again
 * or a Discard, as under "Waiting for you" there. Live
 * updates refresh the drafts, so it follows the agent's drafts and every Apply.
 */
function ActivityItem({ focus, current }: { focus: { focus?: string }; current: boolean }) {
  const waiting = useDrafts().data?.drafts.filter(isWaitingDraft).length;
  const label = !waiting ? "Activity" : `Activity: ${waiting} ${waiting === 1 ? "draft" : "drafts"} waiting for you`;
  return (
    <MenuItem
      page="activity"
      label={label}
      current={current}
      link={
        <Link to="/activity" search={focus} aria-label={label} aria-current={current ? "page" : undefined} className="relative">
          <History />
          <MenuCount count={waiting} testId="activity-count" />
        </Link>
      }
    />
  );
}
