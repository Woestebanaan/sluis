/**
 * Settings (/settings), from the gear at the bottom of the menu or the command menu (PLAN.md
 * section 15, and milestone 28). Every setting is a line of settings.jsonc in the data folder,
 * which holds only what I changed; the page is that file with words around it, and each row
 * saves by itself (setting-row.tsx). It's laid out as VS Code's settings are
 * (docs/notes/vscode-settings-editor.md): the settings are one list to scroll, section under
 * section, with the page's menu beside it. The menu brings a section into view, or a part of
 * one (a tool's settings, a model's, the skills), and follows the list while it scrolls. The
 * section is in the address (?section=ai), and a part of it too (?section=ai&part=skills), so a
 * message that says where to set something can link straight there. On a narrow window the menu
 * lies across the top instead.
 *
 * Under a line in the menu is what isn't a setting, each showing on its own: Variables, Secrets,
 * About and Reset. Secrets are kept apart from the settings on purpose (secret-settings.tsx): a setting
 * only names one, and its row is a window on it (secret-slot.tsx). Secrets carries a mark in
 * the menu when one wants looking at (lib/secret-rows.ts), so that shows from any section.
 * Memories, which were here too, have a page of their own (memories-page.tsx).
 *
 * Above the list, in one row that stays at the top while the page scrolls under it, so a
 * setting can be looked for from anywhere in the list:
 * - A search, as wide as the page: what's typed is looked for in every setting's title, id and description (core's
 *   settings-search.ts) and in the sections' own names, and what's found shows in place of the
 *   list. A setting found is a link to its row (?setting=connections.jira.projects), which comes into view
 *   and is marked for a moment. Escape, or the cross, brings the list back. What's found
 *   shows from its start, also when the list was scrolled far down.
 * - Changed, with how many, at the row's end: shows, in place of the list, every setting whose
 *   value is from the file, by section.
 *
 * The file itself is opened from the command menu (Open settings.jsonc, command-menu.tsx) and
 * from a row's gear, not from a button here. Where sluis can't open a file (not the desktop
 * app), the file's path is under the search instead.
 *
 * And above the list, when they apply: the settings whose line was changed outside sluis and
 * that decide where a token is sent, what a change of mine writes, or what the agent may save without asking, which aren't used until I
 * say so here; and what's wrong in the file, each with its line.
 *
 * - Connections: Jira and Azure DevOps with their projects, and which secrets hold their tokens
 *   (connection-settings.tsx).
 * - Mapping: which of each tool's fields mean what, and which boards are read
 *   (mapping-settings.tsx). The worker finds most of it; this is where it's changed.
 * - AI: whether it's on (off until I turn it on, and then with a chat model), the chat and
 *   embeddings models, whether fields have their agents, the skills, the MCP servers, and whether
 *   duplicate detection runs (ai-settings.tsx). Its icon is the agent's own. Skills and MCP
 *   servers were sections of their own until 2026-12-18 ("Move skills and mcp under AI in the
 *   settings page") and are under AI everywhere since: here, in a new settings.jsonc and in
 *   the command menu, which has a command for a section and none for a part of one.
 * - Terminals (PLAN.md M31): the switch for terminals as a whole, the clusters, the kinds of
 *   terminal and how long an ended one stays (terminals/terminal-settings.tsx).
 * - Planning: how the critical path counts days.
 * - Notifications: which kinds sluis tells me about, as the system's own notifications, and
 *   whether a comment's first words show (notification-settings.tsx; M27, step 8).
 * - Background jobs: the worker's jobs with when they run, how they're doing and Run now
 *   (job-settings.tsx).
 * - Variables (PLAN.md M38): texts a setting names as ${variable:name}, mine and what sluis knows
 *   of this computer, each with its value (variable-settings.tsx).
 * - Secrets: the tokens and keys by name, which a setting names as ${secret:name}.
 * - About: which version of sluis this page is: the release, its commit and when it was built
 *   (vite.config.ts); in the app's own window, whose shell does the updating, also Check for
 *   updates (or Restart to update) beside the version with how updates are going below it, and
 *   Look for new versions, when sluis looks (update-settings.tsx; M27, step 9d).
 * - Reset: clears what sluis keeps, the parts I pick or all of it, and starts it again
 *   (reset-settings.tsx). Listed only in the desktop app, whose api has the reset route.
 */
import { connectedTools, matchesSearch, RENAMED_COPY_FILE, searchSettings, SETTING_SECTION_LABELS, settingIdNow, SETTINGS, type SettingId, type SettingsValues, type SettingsView } from "@planner/core";
import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { Bell, Bot, ChartGantt, Info, KeyRound, PencilLine, Plug, RotateCcw, Search, Shuffle, SquareTerminal, Timer, TriangleAlert, Variable, X, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AiSettings } from "@/components/ai-settings";
import { ConnectionSettings } from "@/components/connection-settings";
import { Problem } from "@/components/item-actions";
import { JobSettings } from "@/components/job-settings";
import { MappingSettings } from "@/components/mapping-settings";
import { NotificationSettings } from "@/components/notification-settings";
import { ResetSettings } from "@/components/reset-settings";
import { NewSecretButton, SecretSettings } from "@/components/secret-settings";
import { Setting } from "@/components/setting";
import { TerminalSettings } from "@/components/terminals/terminal-settings";
import { MarkedSetting } from "@/components/setting-row";
import { UpdateModeRow, VersionWithUpdates } from "@/components/update-settings";
import { VariableActions, VariableSettings } from "@/components/variable-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/toggle";
import { ApiError } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { useChangeSettings, useConfirmSettings, useRenameSettingLines, useResetStatus, useSecrets, useSettings } from "@/lib/queries";
import { secretsToMind } from "@/lib/secret-rows";
import { changedBySection, changedCount, fileProblems, putBack, valuesOf, waitingSettings } from "@/lib/setting-rows";
import { ANCHOR, isListSection, LIST_SECTIONS, partAnchor, partsOf, sectionAnchor, sectionOf, SETTINGS_SECTIONS, type SettingsSection } from "@/lib/settings-sections";

/** A part of a section: a heading in it that the menu lists under the section. A tool's settings, a model's, the skills. */
interface Part {
  key: string;
  label: string;
}

interface Section {
  label: string;
  icon: LucideIcon;
  title: string;
  description?: string;
  /** More words the search finds the section by, for what it holds that isn't in the list of settings. */
  words?: string;
  /**
   * Its parts as they show now, when that's fewer than its settings' ids name (lib/settings-sections.ts,
   * partsOf; components/settings-part.tsx gives each its place).
   */
  parts?: (values: SettingsValues) => Part[];
  /** What's beside its title. */
  action?: () => ReactNode;
  content: () => ReactNode;
}

const SECTIONS: Record<SettingsSection, Section> = {
  connections: {
    label: SETTING_SECTION_LABELS.connections,
    icon: Plug,
    title: "Connections",
    description: "Where sluis reads your work. A token is kept in Secrets: its row here says which secret it is, and takes the token.",
    content: () => <ConnectionSettings />,
  },
  mapping: {
    label: SETTING_SECTION_LABELS.mapping,
    icon: Shuffle,
    title: "Mapping",
    description: "Which of your tools' fields hold what, and which boards are read. sluis fills this in from the tool; change it when it guessed wrong, which reads everything again.",
    // A tool's mapping shows once the tool is connected.
    parts: (values) => {
      const connected = connectedTools(values);
      return partsOf("mapping").filter(({ key }) => (key === "jira" ? connected.jira : connected.azureDevOps));
    },
    content: () => <MappingSettings />,
  },
  ai: {
    label: SETTING_SECTION_LABELS.ai,
    icon: Bot,
    title: "AI",
    description: "The models sluis asks, and what its agents know and can use. AI is on while a chat model is set, and off without one.",
    words:
      "memories memories.jsonc general knowledge field agents skill skills SKILL.md instructions learn how to steps command mcp model context protocol server servers tools playwright browser search",
    content: () => <AiSettings />,
  },
  terminals: {
    label: "Terminals",
    icon: SquareTerminal,
    title: "Terminals",
    description: "A terminal is a shell in a short-lived container on a Kubernetes cluster, started for a task. It gets only what you add.",
    words: "terminal terminals container cluster kubernetes minikube namespace shell claude code qwen harness",
    content: () => <TerminalSettings />,
  },
  planning: {
    label: SETTING_SECTION_LABELS.planning,
    icon: ChartGantt,
    title: "Planning",
    description: "How the Planning view's critical path counts the room between two items.",
    content: () => <Setting id="planning.days" />,
  },
  notifications: {
    label: SETTING_SECTION_LABELS.notifications,
    icon: Bell,
    title: "Notifications",
    description: "What sluis tells you about while it runs, as your system's own notifications. A click on one opens it in sluis.",
    content: () => <NotificationSettings />,
  },
  jobs: {
    label: SETTING_SECTION_LABELS.jobs,
    icon: Timer,
    title: "Background jobs",
    description: "What sluis does on its own, and when. A job only reads from Jira and Azure DevOps.",
    content: () => <JobSettings />,
  },
  variables: {
    label: "Variables",
    icon: Variable,
    title: "Variables",
    description: "Texts any setting can name, such as this computer's address. They aren't secret.",
    words: "variable ${variable: reference placeholder machine computer ip address host name home user variables.jsonc",
    action: () => <VariableActions />,
    content: () => <VariableSettings />,
  },
  secrets: {
    label: "Secrets",
    icon: KeyRound,
    title: "Secrets",
    description: "The tokens and keys sluis keeps, each under a name. A setting only says which one it uses.",
    words: "token tokens key keys password credentials PAT runs out expires",
    action: () => <NewSecretButton />,
    content: () => <SecretSettings />,
  },
  about: { label: "About", icon: Info, title: "About sluis", words: "version release commit built update updates new versions check restart", content: () => <About /> },
  reset: {
    label: "Reset",
    icon: RotateCcw,
    title: "Reset",
    description: "Start over: clear what sluis keeps on this computer, a part at a time or all of it. Nothing in Jira or Azure DevOps changes.",
    words: "factory erase delete data forget",
    content: () => <ResetSettings />,
  },
};

/** The sections by name, each with its icon, for the command menu's "Settings: …" commands, a section's and each of its parts'. */
export const SETTINGS_SECTION_LIST = SETTINGS_SECTIONS.map((key) => ({ key, label: SECTIONS[key].label, icon: SECTIONS[key].icon }));

/** The first of what isn't a setting: the menu has a line above it. */
const FIRST_APART = SETTINGS_SECTIONS.find((key) => !isListSection(key));

/** The search row, which stays at the top of the page's scroll: what's under it is out of sight. */
const BAR = "data-settings-bar";
/** Where the list's top edge is on the screen: the page's own top edge, and under the search row that stays there. */
const topEdge = (box: HTMLElement): number => box.getBoundingClientRect().top + (box.querySelector<HTMLElement>(`[${BAR}]`)?.offsetHeight ?? 0);

/** How far under the list's top edge a place the menu brings into view comes to rest. */
const PLACE_GAP_PX = 16;
/** How far under the list's top edge a place counts as the one in view. */
const IN_VIEW_PX = 2 * PLACE_GAP_PX;
/** How long a place the menu brought into view is brought back when the page above it still grows: a section whose rows arrive a moment later. */
const HOLD_MS = 1_500;

/**
 * Which place of the list is in view, for the menu to follow, and a way to bring one into view.
 * A place the menu brought there counts as the one in view until I scroll myself: the last
 * sections are too short to reach the top, and the menu should still say what I picked.
 */
function usePlaces(showing: boolean, ready: boolean) {
  const scroller = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [seen, setSeen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [goal, setGoal] = useState<{ place: string; or?: string | undefined; turn: number } | null>(null);

  // Follows the scroll: the last place whose top has passed the line under the list's top edge.
  useEffect(() => {
    const box = scroller.current;
    if (!box || !showing || !ready) {
      setSeen(null);
      return;
    }
    let frame = 0;
    const look = () => {
      frame = 0;
      const line = topEdge(box) + IN_VIEW_PX;
      let found: string | null = null;
      for (const place of box.querySelectorAll<HTMLElement>(`[${ANCHOR}]`)) {
        if (place.getBoundingClientRect().top > line) break;
        found = place.id;
      }
      setSeen(found);
    };
    const soon = () => {
      frame ||= requestAnimationFrame(look);
    };
    // Scrolling that's mine, not the menu's: what's in view counts again.
    const mine = () => setPicked(null);
    look();
    box.addEventListener("scroll", soon, { passive: true });
    for (const kind of ["wheel", "touchmove", "keydown", "pointerdown"] as const) box.addEventListener(kind, mine, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      box.removeEventListener("scroll", soon);
      for (const kind of ["wheel", "touchmove", "keydown", "pointerdown"] as const) box.removeEventListener(kind, mine);
    };
  }, [showing, ready]);

  // Brings the goal into view, and again while the page above it still grows.
  useEffect(() => {
    const box = scroller.current;
    if (!goal || !box || !showing || !ready) return;
    // The page's own scroll and nothing else: scrollIntoView would move every box around it that can be moved.
    const show = () => {
      const place = document.getElementById(goal.place) ?? (goal.or ? document.getElementById(goal.or) : null);
      if (place) box.scrollTop += place.getBoundingClientRect().top - topEdge(box) - PLACE_GAP_PX;
    };
    setPicked(goal.place);
    show();
    // Once a new address has rendered, the router puts a scrolled page back where it was (main.tsx), which is after this.
    let stop = router.subscribe("onRendered", () => {
      stop();
      stop = () => {};
      show();
    });
    let held = true;
    const resized = new ResizeObserver(() => {
      if (held) show();
    });
    if (box.firstElementChild) resized.observe(box.firstElementChild);
    const let_go = () => {
      held = false;
    };
    for (const kind of ["wheel", "touchmove", "keydown", "pointerdown"] as const) box.addEventListener(kind, let_go, { passive: true });
    const timer = setTimeout(let_go, HOLD_MS);
    return () => {
      stop();
      resized.disconnect();
      clearTimeout(timer);
      for (const kind of ["wheel", "touchmove", "keydown", "pointerdown"] as const) box.removeEventListener(kind, let_go);
    };
  }, [goal, showing, ready, router]);

  return {
    scroller,
    /** The place the menu marks: what it brought into view, else what scrolled there. */
    at: showing ? (picked ?? seen) : null,
    /** `or` is where to go when the place isn't on the page: a part the address names that its section doesn't have. */
    bring: (place: string, or?: string) => setGoal((last) => ({ place, or, turn: (last?.turn ?? 0) + 1 })),
  };
}

export function SettingsPage() {
  const search = useSearch({ from: "/_site/settings" });
  const current = search.section ?? SETTINGS_SECTIONS[0];
  // Only the desktop app answers the reset route; elsewhere the section isn't listed, though its address still says why.
  const resetOffered = useResetStatus().isSuccess;
  const listed = SETTINGS_SECTIONS.filter((key) => key !== "reset" || resetOffered || current === "reset");
  const view = useSettings().data;
  const values = valuesOf(view);
  const secrets = useSecrets().data?.secrets;
  const [typed, setTyped] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const query = typed.trim();
  /** A section or a setting was picked: it shows, and the search and the filter are over. */
  const showSection = () => {
    setTyped("");
    setOnlyChanged(false);
  };
  // The settings' sections show together, as one list; what isn't a setting shows on its own.
  const showingList = !onlyChanged && !query && isListSection(current);
  const { scroller, at, bring } = usePlaces(showingList, view !== undefined);

  // The address names a section of the list, or a part of one: it comes into view. Not the first on arriving,
  // which is where the page starts, and not when the address names a setting too, whose row comes into view itself.
  const arrived = useRef(false);
  useEffect(() => {
    const first = !arrived.current;
    arrived.current = true;
    // What isn't a setting shows on its own, from its top.
    if (!isListSection(current)) {
      if (!first) scroller.current?.scrollTo({ top: 0 });
      return;
    }
    if (search.setting || (first && current === SETTINGS_SECTIONS[0] && !search.part)) return;
    // A part the address names, or its section's top when the section has no such part.
    if (search.part) bring(partAnchor(current, search.part), sectionAnchor(current));
    else bring(sectionAnchor(current));
    // Not on `bring`, which is made anew at each render and does the same.
  }, [current, search.setting, search.part]);

  // What a search or the filter shows comes in place of the list, which may be scrolled far down:
  // it shows from its start, under the search row. Not when the list comes back, which a section
  // picked in the menu brings into view itself.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !body.current || (!query && !onlyChanged)) return;
    const past = topEdge(box) + PLACE_GAP_PX - body.current.getBoundingClientRect().top;
    if (past > 0) box.scrollTop -= past;
  }, [query, onlyChanged]);

  // The section the menu marks: in the list, the one in view; else the one that shows.
  const inView = at === null ? undefined : LIST_SECTIONS.find((key) => at === sectionAnchor(key) || at.startsWith(`${sectionAnchor(key)}-`));
  const marked = showingList ? (inView ?? (at === null ? LIST_SECTIONS[0] : current)) : onlyChanged || query ? undefined : current;
  const mind = secrets ? secretsToMind(values, secrets, new Date()) : [];
  const mindId = useId();
  const changedId = useId();
  const changed = view ? changedCount(view) : 0;
  const link = "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50";

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">What sluis reads and asks, how it tells you, and what it does on its own.</p>
        </header>
        {/*
          The search takes the row's width, and Changed stands at its end. The row stays at the top while the
          page scrolls under it: it's as wide as the page's column with its padding, and what scrolls fades
          out under it. Its margins take back the room its own padding adds.
        */}
        <div
          {...{ [BAR]: "" }}
          className="sticky top-0 z-20 -mx-4 -my-2 flex items-center gap-2 bg-background px-4 py-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-background after:to-transparent"
        >
          <SearchBox value={typed} onChange={setTyped} />
          <Toggle
            variant="outline"
            size="sm"
            className="h-9 shrink-0"
            pressed={onlyChanged}
            onPressedChange={setOnlyChanged}
            aria-describedby={changed > 0 ? changedId : undefined}
            title="Shows only the settings you changed: the ones settings.jsonc has a line for"
          >
            <PencilLine />
            Changed
            {changed > 0 && (
              <Badge variant="secondary" className="px-1.5 tabular-nums" aria-hidden>
                {changed}
              </Badge>
            )}
          </Toggle>
          {changed > 0 && (
            <span id={changedId} className="sr-only">
              {changed === 1 ? "One setting is changed" : `${changed} settings are changed`}
            </span>
          )}
        </div>
        {view && !view.canOpen && (
          <p className="text-xs text-muted-foreground">
            Every setting is a line of settings.jsonc. It's at <code className="font-mono break-all select-all">{view.file}</code>
          </p>
        )}
        <div ref={body} className="flex flex-col gap-4 md:flex-row md:items-start md:gap-8">
          {/* Beside the list on a wide window, where it stays in sight while the list scrolls, under the search row; across the top on a narrow one. */}
          <nav aria-label="Settings" className="-mx-1 shrink-0 overflow-x-auto px-1 md:sticky md:top-17 md:mx-0 md:w-48 md:overflow-visible md:px-0">
            <ul className="flex gap-1 md:flex-col md:gap-0.5">
              {listed.map((key) => {
                const { label, icon: Icon, parts } = SECTIONS[key];
                const active = key === marked;
                const shown = active && showingList ? (parts?.(values) ?? partsOf(key)) : [];
                return (
                  <Fragment key={key}>
                    {/* What isn't a setting is under a line: Variables, Secrets, About and Reset. */}
                    {key === FIRST_APART && <li aria-hidden className="mx-1 shrink-0 border-l md:mx-0 md:my-2 md:border-t md:border-l-0" />}
                    <li className="shrink-0">
                      <MenuLink
                        section={key}
                        current={active ? "page" : undefined}
                        describedBy={key === "secrets" && mind.length > 0 ? mindId : undefined}
                        // A section picked while searching or filtering shows: the search is over. One of the list comes into view, also when it's the address's already.
                        onPick={() => {
                          showSection();
                          if (isListSection(key)) bring(sectionAnchor(key));
                        }}
                        className={cn(link, active ? (shown.length > 0 ? "font-medium text-foreground" : "bg-accent font-medium text-accent-foreground") : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden />
                        {label}
                        {key === "secrets" && mind.length > 0 && (
                          <span aria-hidden title={mind.map(({ why }) => why).join("\n")} className="ml-auto flex items-center gap-1 pl-2 text-xs font-medium text-destructive tabular-nums">
                            <TriangleAlert className="size-3.5" />
                            {mind.length}
                          </span>
                        )}
                      </MenuLink>
                      {key === "secrets" && mind.length > 0 && (
                        <span id={mindId} className="sr-only">
                          {mind.length === 1 ? "One secret wants looking at" : `${mind.length} secrets want looking at`}: {mind.map(({ why }) => why).join(" ")}
                        </span>
                      )}
                      {shown.length > 0 && (
                        <ul aria-label={`In ${label}`} className="mb-1 ml-4 hidden flex-col border-l md:flex">
                          {shown.map((part) => {
                            const place = partAnchor(key, part.key);
                            const here = at === place;
                            return (
                              <li key={part.key}>
                                <MenuLink
                                  section={key}
                                  part={part.key}
                                  current={here ? "location" : undefined}
                                  onPick={() => bring(place)}
                                  className={cn(
                                    "-ml-px block border-l py-1 pl-4 text-[13px] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                                    here ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {part.label}
                                </MenuLink>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  </Fragment>
                );
              })}
            </ul>
          </nav>
          <div className="flex min-w-0 flex-1 flex-col gap-6">
            {view && <WaitingSettings view={view} />}
            {view && <RenamedLines view={view} />}
            {view && <FileProblems view={view} />}
            <MarkedSetting value={search.setting}>
              {onlyChanged ? (
                <ChangedSettings view={view} query={query} />
              ) : query ? (
                <SearchResults query={query} listed={listed} onOpen={showSection} />
              ) : showingList ? (
                // Room under the last section, so it comes further up than the window's bottom edge.
                <div className="flex flex-col gap-8 pb-24">
                  {LIST_SECTIONS.map((key) => (
                    <SectionBlock key={key} section={key} />
                  ))}
                </div>
              ) : (
                <SectionBlock key={current} section={current} />
              )}
            </MarkedSetting>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A link in the page's menu, to a section or to a part of one. Not the router's Link, which
 * says of a link to the address that it's the current page: here the menu says what's in view,
 * and the address needn't name that, since scrolling the list doesn't change it. Going from
 * section to section isn't a step to go back through, the list stays where it is for the menu
 * to scroll, and an item opened while here (from the command menu or the agent) stays open.
 */
function MenuLink({
  section,
  part,
  current,
  describedBy,
  onPick,
  className,
  children,
}: {
  section: SettingsSection;
  part?: string;
  current: "page" | "location" | undefined;
  describedBy?: string | undefined;
  onPick: () => void;
  className: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const search = (previous: Record<string, unknown>) => ({ ...previous, section: section === SETTINGS_SECTIONS[0] ? undefined : section, part, setting: undefined, secret: undefined });
  return (
    <a
      href={router.history.createHref(router.buildLocation({ to: "/settings", search }).href)}
      aria-current={current}
      aria-describedby={describedBy}
      className={className}
      onClick={(event) => {
        // A click that asks for another window or tab is the browser's.
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        onPick();
        void router.navigate({ to: "/settings", search, replace: true, resetScroll: false });
      }}
    >
      {children}
    </a>
  );
}

/** A section of the page: its title and what it's for, what's beside the title, and its content. A region named after its title, and a place the menu brings into view. */
function SectionBlock({ section }: { section: SettingsSection }) {
  const { title, description, action, content } = SECTIONS[section];
  return (
    <Block id={sectionAnchor(section)} title={title} action={action?.()} {...(description ? { description } : {})}>
      {content()}
    </Block>
  );
}

function SearchBox({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return (
    <InputGroup className="flex-1">
      <InputGroupAddon>
        <Search aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            onChange("");
          }
        }}
        placeholder="Search settings"
        aria-label="Search settings"
        // The browser's own clear button would sit beside this one.
        className="[&::-webkit-search-cancel-button]:appearance-none"
        autoComplete="off"
        spellCheck={false}
      />
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear the search" title="Clear the search" onClick={() => onChange("")}>
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

/**
 * The settings whose line was changed outside sluis and isn't used yet: sluis asks first, since
 * each decides where a token is sent, what a change of mine writes, or what the agent may save without asking. "Use it" says yes to what
 * the line said when the page showed it; "Put it back" writes what's in use into the file again.
 */
function WaitingSettings({ view }: { view: SettingsView }) {
  const waiting = waitingSettings(view);
  const confirm = useConfirmSettings();
  const back = useChangeSettings();
  const titleId = useId();
  if (waiting.length === 0) return null;
  const busy = confirm.isPending || back.isPending;
  const use = (ids: readonly SettingId[]) => {
    back.reset();
    confirm.mutate(Object.fromEntries(ids.map((id) => [id, view.held[id]])));
  };
  const refused = confirm.error instanceof ApiError ? confirm.error.fields : {};
  const several = waiting.length > 1;
  // What went wrong that isn't said at one of the settings.
  const problem = back.isError ? errorMessage(back.error) : confirm.isError && !waiting.some(({ id }) => refused[id]) ? errorMessage(confirm.error) : null;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border border-amber-500/50 bg-amber-500/5 p-4">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-sm font-medium">
          Changed outside sluis, and waiting for your yes
        </h2>
        <p className="text-sm text-muted-foreground">
          settings.jsonc was changed outside sluis, in an editor or by another program. {several ? "These settings decide" : "This setting decides"} where a token is sent, what a change of yours
          writes, or what the agent may save without asking, so sluis asks before it uses what the file says now. Until you say so, what counted before stays in use.
        </p>
      </div>
      <ul aria-label="Settings that wait for your yes" className="flex flex-col divide-y rounded-md border bg-background">
        {waiting.map(({ id, title, inUse, fileSays }) => (
          <li key={id} aria-label={title} className="flex flex-col gap-2 p-3">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-sm font-medium">{title}</span>
              <code className="font-mono text-xs text-muted-foreground">{id}</code>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
              <dt className="text-muted-foreground">In use now</dt>
              <dd className="break-all">{inUse}</dd>
              <dt className="text-muted-foreground">The file says</dt>
              <dd className="break-all">{fileSays}</dd>
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" disabled={busy} title="Uses what the file says from now on" onClick={() => use([id])}>
                Use it
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                title="Writes what's in use now into settings.jsonc again"
                onClick={() => {
                  confirm.reset();
                  back.mutate(putBack(view, id));
                }}
              >
                Put it back
              </Button>
            </div>
            <Problem text={refused[id] ?? null} />
          </li>
        ))}
      </ul>
      {several && (
        <div>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => use(waiting.map(({ id }) => id))}>
            Use all
          </Button>
        </div>
      )}
      <Problem text={problem} />
    </section>
  );
}

/**
 * The lines of settings.jsonc under an id their setting had before (M36): still read, and one
 * click gives each its id of today in place, with a copy of the file as it was kept beside it.
 */
function RenamedLines({ view }: { view: SettingsView }) {
  const rename = useRenameSettingLines();
  const titleId = useId();
  const renamed = view.problems.flatMap((problem) => {
    const now = problem.kind === "renamed" && problem.id ? settingIdNow(problem.id) : undefined;
    return problem.id && now ? [{ from: problem.id, to: now, line: problem.line }] : [];
  });
  if (renamed.length === 0) return null;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
      <h2 id={titleId} className="font-medium">
        {renamed.length === 1 ? "A line of settings.jsonc has a new name" : `${renamed.length} lines of settings.jsonc have new names`}
      </h2>
      <p className="text-muted-foreground">They still work. Rename them gives each its new name, where it is, with its value and its comment.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={rename.isPending} onClick={() => rename.mutate()}>
          {rename.isPending ? "Renaming…" : "Rename them"}
        </Button>
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none">More</summary>
        <p className="mt-1">
          The ids now say where Settings shows each setting. A copy of the file as it was stays beside it, as {RENAMED_COPY_FILE}. A line whose new name is in the file too is taken
          out, since the new one counts.
        </p>
        <ul aria-label="Lines with a new name" className="mt-1 flex flex-col gap-0.5">
          {renamed.map(({ from, to, line }) => (
            <li key={`${from} ${line ?? ""}`}>
              {line !== undefined && <span>Line {line}: </span>}
              <code className="font-mono">{from}</code> → <code className="font-mono">{to}</code>
            </li>
          ))}
        </ul>
      </details>
      {rename.isError && <Problem text={errorMessage(rename.error)} />}
    </section>
  );
}

/** What's wrong in settings.jsonc, each with its line when the file's reader knows it. A line with a mistake isn't used; the rest of the file is. */
function FileProblems({ view }: { view: SettingsView }) {
  const problems = fileProblems(view);
  const titleId = useId();
  if (problems.length === 0) return null;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
      <h2 id={titleId} className="font-medium text-destructive">
        What's wrong in settings.jsonc
      </h2>
      <ul className="flex flex-col gap-1.5">
        {problems.map(({ line, message }) => (
          <li key={`${line ?? ""} ${message}`}>
            {line !== undefined && <span className="font-medium">Line {line}: </span>}
            {message}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Every setting whose value is from the file, by the section it's set in, each with its Reset:
 * what the Changed filter shows in place of the section. With words in the search, only the
 * changed settings that have them.
 */
function ChangedSettings({ view, query }: { view: SettingsView | undefined; query: string }) {
  if (!view) return <Skeleton className="h-72" aria-label="Loading the settings" />;
  const found = query ? new Set<string>(searchSettings(SETTINGS, query)) : null;
  const groups = changedBySection(view)
    .map((group) => ({ ...group, ids: group.ids.filter((id) => !found || found.has(id)) }))
    .filter((group) => group.ids.length > 0);
  const count = groups.reduce((sum, group) => sum + group.ids.length, 0);
  const description =
    count > 0
      ? `${count} ${count === 1 ? "setting has" : "settings have"} a line in settings.jsonc${query ? ` and "${query}"` : ""}. Reset takes a line out, and the setting goes back to its default, or to what sluis found.`
      : query
        ? `No changed setting has "${query}". Clear the search to see every changed one.`
        : "No setting is changed: each is at its default, or as sluis found it. settings.jsonc holds only what you change.";
  return (
    <Block title="Changed settings" description={description}>
      {count > 0 && (
        <div className="flex flex-col gap-6">
          {groups.map(({ section, ids }) => (
            <section key={section} aria-label={`Changed in ${SECTIONS[section].label}`} className="flex flex-col gap-5">
              <h3 className="border-b pb-1 text-sm font-medium">{SECTIONS[section].label}</h3>
              {ids.map((id) => (
                <Setting key={id} id={id} />
              ))}
            </section>
          ))}
        </div>
      )}
    </Block>
  );
}

/**
 * What a search finds, in place of the section: the sections whose own name or description has
 * the words, then the settings, best first. A section is a link to it; a setting to its section
 * and its row there.
 */
function SearchResults({ query, listed, onOpen }: { query: string; listed: readonly SettingsSection[]; onOpen: () => void }) {
  const sections = listed.filter((key) => matchesSearch(`${SECTIONS[key].label} ${SECTIONS[key].title} ${SECTIONS[key].description ?? ""} ${SECTIONS[key].words ?? ""}`, query));
  const settings = searchSettings(SETTINGS, query);
  const count = sections.length + settings.length;
  // The section before the setting in the address, whichever was there before; an item that's open stays open.
  const to =
    (key: SettingsSection, setting?: SettingId) =>
    ({ section: _section, setting: _setting, part: _part, ...rest }: { focus?: string | undefined; section?: SettingsSection | undefined; setting?: string | undefined; part?: string | undefined }) => ({
      ...rest,
      section: key === SETTINGS_SECTIONS[0] ? undefined : key,
      setting,
    });
  const row = "flex flex-col gap-1 rounded-md px-3 py-2.5 outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50";
  return (
    <Block title="Search results" description={count === 0 ? `Nothing in Settings has "${query}". Try another word, or pick a section.` : `${count} ${count === 1 ? "place" : "places"} in Settings ${count === 1 ? "has" : "have"} "${query}".`}>
      {count > 0 && (
        <ul aria-label="Search results" className="-mx-1 flex flex-col gap-0.5">
          {sections.map((key) => {
            const { label, icon: Icon, description } = SECTIONS[key];
            return (
              <li key={`section-${key}`}>
                <Link to="/settings" search={to(key)} replace onClick={onOpen} className={row}>
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    {label}
                  </span>
                  {description && <span className="line-clamp-2 text-sm text-muted-foreground">{description}</span>}
                </Link>
              </li>
            );
          })}
          {settings.map((id) => {
            const { title, description } = SETTINGS[id];
            const section = sectionOf(id);
            return (
              <li key={id}>
                <Link to="/settings" search={to(section, id)} replace onClick={onOpen} className={row}>
                  <span className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-medium">{title}</span>
                    <span className="text-xs text-muted-foreground">in {SECTIONS[section].label}</span>
                  </span>
                  <span className="line-clamp-2 text-sm text-muted-foreground">{description}</span>
                  <span className="font-mono text-xs text-muted-foreground">{id}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Block>
  );
}

/** A heading with what it's for, what's beside it, and what's under it, as a region named after the heading. With an `id` it's a place the menu brings into view. */
function Block({ id, title, description, action, children }: { id?: string; title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  const titleId = useId();
  return (
    <section id={id} {...(id ? { [ANCHOR]: "" } : {})} aria-labelledby={titleId} className="flex flex-col gap-4">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      {children}
    </section>
  );
}

function About() {
  const { version, commit, builtAt } = __SLUIS_ABOUT__;
  return (
    <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-2 text-sm">
      <dt className="text-muted-foreground">Version</dt>
      <dd>
        {/* In the app's own window, with Check for updates beside it and how updates go below. */}
        <VersionWithUpdates>
          <span>{version ? `v${version}` : "Unknown"}</span>
        </VersionWithUpdates>
      </dd>
      <dt className="text-muted-foreground">Commit</dt>
      <dd className="tabular-nums" title={commit || undefined}>
        {commit ? commit.slice(0, 7) : "Unknown"}
      </dd>
      <dt className="text-muted-foreground">Built</dt>
      <dd>{dateTime(builtAt)}</dd>
      <UpdateModeRow />
    </dl>
  );
}
