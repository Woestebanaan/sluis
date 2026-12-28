/**
 * The command menu, from the search field in the top bar or its shortcuts (Ctrl/⌘+K and "/" to
 * start with; Settings, Keyboard shortcuts, as all of them are): one place to find work items, to get around and to start every command. Opened with nothing typed, it
 * shows only where to go and what to make: the views, the activity, the memories and Settings
 * (Go to), and New item (Create). As you type it offers, in this order:
 *
 * - the item with that id, when what's typed is one (SHOP-14, #1207);
 * - commands whose names have the words: Go to and Create (the views keep the filters and the
 *   selected item, the activity and the memories the selected item, like the menu on the left);
 *   Sync now, as the top bar's button (lib/sync-now.ts); Go back and Go forward, as its arrows (nav-history.tsx); each of
 *   Settings' sections (Settings: Secrets) and each part of one, named as the page's headings
 *   and settings.jsonc's name it (Settings: AI › MCP servers, M36); Open settings.jsonc, which hands the file to this
 *   computer's editor, where sluis can open a file (the desktop app): the menu is the one
 *   place it's started from, and a row's gear opens it at that setting's line
 *   (setting-row.tsx); Open memories.jsonc, the same for the memories' file, which the
 *   Memories page opens too; What's new, and in the app's own window Check for updates and, once a
 *   new version is downloaded, Restart to update (lib/updates.ts); Report a bug
 *   (components/bug-report.tsx);
 * - filtering the view that's open by the words (what the search field used to do), and
 *   asking the agent them, while AI is on;
 * - items whose title, description or id match, from every tool, which open in the details;
 * - the settings whose title, id (also one it had before) or description have the words (core's
 *   settings-search.ts), each saying where it is (AI › MCP servers) and opening its row there.
 *   Last, so they never stand before the items.
 *
 * A page's shortcut (Settings, Keyboard shortcuts; lib/shortcuts.ts listens for them) runs its
 * page's command here, and the commands that have one show it. The keys of the page that's open
 * lead to the start page, as a click on its icon in the menu does (nav-menu.tsx).
 *
 * While AI is off nothing in it is for a model (CLAUDE.md, hard rule 10): no Memories, its
 * shortcut, Open memories.jsonc, Ask the agent, AI's parts that are, or a setting that is.
 *
 * What matches comes from lib/command-search.ts.
 * Built from shadcn's Command (cmdk) in a Dialog, the same parts as its CommandDialog, which
 * can't turn off cmdk's own filtering: the items come from the api's search, which also
 * matches descriptions, so the menu filters only its own commands.
 */
import { displayIdOf, isAiOnlyPart, isAiOnlySetting, searchSettings, settingPlaceWords, SHORTCUT_PAGES, shortcutAria, shortcutWords, settingSection, type SettingId, type ViewItem } from "@planner/core";
import { useCanGoBack, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Bot, Bug, CircleFadingArrowUp, FileJson, Filter, History, House, Loader2, NotebookPen, Plus, RefreshCw, RotateCw, Search, Settings, SlidersHorizontal, Sparkles, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { shownId } from "@/components/draft-mark";
import { useCanGoForward } from "@/components/nav-history";
import { NewItemDialog } from "@/components/new-item-dialog";
import { SETTINGS_SECTION_LIST } from "@/components/settings-page";
import { toast } from "@/components/ui/toast";
import { startBugReport } from "@/components/bug-report";
import { showWhatsNew } from "@/components/whats-new";
import { ItemTypeIcon } from "@/components/tool-style";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAskAgent } from "@/lib/ask-agent";
import { RESULTS, useCommandSearch, type MenuCommand } from "@/lib/command-search";
import { useCurrentQuery, useCurrentView } from "@/lib/current-view";
import { useFocusId, useSelectItem } from "@/lib/details";
import { errorMessage } from "@/lib/format";
import { api } from "@/lib/api";
import { useAiOn, useConnections, useMemories, useMeta, useSettings, useSettingsList, useTerminalsOn } from "@/lib/queries";
import { isOfNoConnection, isRow, settingOfId } from "@/lib/setting-rows";
import { useShortcut, useShortcuts } from "@/lib/shortcuts";
import { startSync, useSyncing } from "@/lib/sync-now";
import { canLook, useUpdates } from "@/lib/updates";
import { cleanQuery, rememberedTools, VIEW_TYPES, VIEWS } from "@/lib/view-spec";
import { isMac } from "@/lib/keys";
import { isListSection, partSearch, partsOf, settingsSearch } from "@/lib/settings-sections";
import { useWhoseItem } from "@/lib/tools-in-use";

/** The commands' groups, in the order they show. Only the first two show with nothing typed (lib/command-search.ts). */
const GROUPS = ["Go to", "Create", "Run", "History", "Settings", "Memories", "Updates", "Help"] as const;

/** Opens the command menu, as its field in the top bar does: the start page's row. */
const openers = new Set<() => void>();
export const openCommandMenu = (): void => {
  for (const open of openers) open();
};

/** A dialog that's open, the command menu's own aside: a shortcut doesn't change the page behind it. */
const DIALOG = '[data-slot="dialog-content"], [data-slot="alert-dialog-content"]';

/** How many settings the words find at most. The Settings page's own search shows them all. */
const SETTING_RESULTS = 5;

export function CommandMenu() {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [text, setText] = useState("");
  const navigate = useNavigate();
  const select = useSelectItem();
  const { ask } = useAskAgent();
  const { data: meta } = useMeta();
  // Ask the agent, Memories and what's for a model in Settings only while AI is on (Settings, under AI; CLAUDE.md, hard rule 10).
  const ai = useAiOn();
  const current = useCurrentView();
  const query = useCurrentQuery();
  const pathname = useLocation().pathname;
  const onActivity = pathname === "/activity";
  const focusId = useFocusId();
  const updates = useUpdates();
  const report = updates?.report;
  // Whether this sluis can hand a file to the computer's editor: the desktop app can.
  const settingsView = useSettings().data;
  const canOpenFile = settingsView?.canOpen ?? false;
  // The settings there are follow from the connections there are, and a connection's part is called what it is.
  const connections = useConnections();
  const settingsList = useSettingsList();
  const connectionTitles = Object.fromEntries(connections.map((connection) => [connection.name, connection.title]));
  const canOpenMemories = useMemories().data?.file.canOpen ?? false;
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const canGoForward = useCanGoForward();
  const syncing = useSyncing();
  const terminalsOn = useTerminalsOn().value;

  const shortcuts = useShortcuts();
  const openedByFind = useRef(false);
  useShortcut("search", () => {
    openedByFind.current = false;
    setOpen(!open);
    return true;
  });
  // On the board and the list the find's (Ctrl/⌘+F) opens it too: only the cards and rows on screen are in the page,
  // so the browser's find would miss the rest. Pressed again while the menu it opened is open,
  // it closes the menu and lets the browser's own find through.
  useShortcut("find", () => {
    if (!/^\/views\/(board|list)(\/|$)/.test(pathname)) return false;
    const again = open && openedByFind.current;
    openedByFind.current = !again;
    setOpen(!again);
    return !again;
  });
  useEffect(() => {
    const opener = () => {
      openedByFind.current = false;
      setOpen(true);
    };
    openers.add(opener);
    return () => void openers.delete(opener);
  }, []);

  const close = () => {
    setOpen(false);
    setText("");
  };
  const run = (action: () => void) => () => {
    close();
    action();
  };

  const focus = focusId ? { focus: focusId } : {};
  const allCommands: MenuCommand[] = [
    ...VIEW_TYPES.map(
      (type): MenuCommand => ({
        id: `view-${type}`,
        label: VIEWS[type].label,
        group: "Go to",
        icon: VIEWS[type].icon,
        keywords: ["view", "open", VIEWS[type].alsoFoundBy],
        // Filters and the selected item carry over, as in the menu on the left.
        shortcut: VIEWS[type].page,
        run: () => void navigate({ to: "/views/$type", params: { type }, search: { ...rememberedTools(type), ...(Object.keys(query).length > 0 ? { query } : {}), ...focus } }),
      }),
    ),
    { id: "activity", label: "Activity", group: "Go to", icon: History, shortcut: "activity", keywords: ["history", "changes", "log"], run: () => void navigate({ to: "/activity", search: focus }) },
    // Terminals (PLAN.md M31), only while they're switched on. New terminal opens the page's own dialog: Start is my click there.
    ...(terminalsOn
      ? ([
          { id: "terminals", label: "Terminals", group: "Go to", icon: SquareTerminal, shortcut: "terminals", keywords: ["shell", "container", "kubernetes", "cluster"], run: () => void navigate({ to: "/terminals", search: focus }) },
          { id: "new-terminal", label: "New terminal", group: "Create", icon: SquareTerminal, keywords: ["shell", "container", "start", "open"], run: () => void navigate({ to: "/terminals", search: { ...focus, new: true } }) },
        ] satisfies MenuCommand[])
      : []),
    // Memories, only while AI is on (CLAUDE.md, hard rule 10): off, its shortcut does nothing either.
    ...(ai
      ? ([
          { id: "memories", label: "Memories", group: "Go to", icon: NotebookPen, shortcut: "memories", keywords: ["memory", "field agent", "remember", "keep in mind", "task"], run: () => void navigate({ to: "/memories", search: focus }) },
        ] satisfies MenuCommand[])
      : []),
    {
      id: "new-item",
      label: "New item",
      group: "Create",
      icon: Plus,
      keywords: ["create", "add", "issue", "work item", "story", "task", "bug"],
      run: () => setCreating(true),
      ...(meta && meta.projects.length === 0 ? { disabled: "No projects synced yet" } : {}),
    },
    {
      id: "settings",
      label: "Settings",
      group: "Go to",
      icon: Settings,
      shortcut: "settings",
      keywords: ["version", "about", "preferences", "connections", "tokens", "models", "reset"],
      // Without the selected item, as from the menu: its details close.
      run: () => void navigate({ to: "/settings" }),
    },
    { id: "start", label: "Start page", group: "Go to", icon: House, keywords: ["home", "welcome", "get started", "connect", "begin"], run: () => void navigate({ to: "/" }) },
    // What the top bar's own buttons do: its Sync, and its two arrows.
    { id: "sync", label: "Sync now", group: "Run", icon: RefreshCw, keywords: ["refresh", "reload", "fetch"], run: startSync, ...(syncing ? { disabled: "Syncing now" } : {}) },
    { id: "go-back", label: "Go back", group: "History", icon: ArrowLeft, shortcut: "back", keywords: ["previous page"], run: () => router.history.back(), ...(canGoBack ? {} : { disabled: "Nothing to go back to" }) },
    { id: "go-forward", label: "Go forward", group: "History", icon: ArrowRight, shortcut: "forward", keywords: ["next page"], run: () => router.history.forward(), ...(canGoForward ? {} : { disabled: "Nothing ahead" }) },
    // Each of Settings' sections, by its name, as the page's own menu lists them, and after it each of its parts, named
    // as the page and settings.jsonc's headings name it: "Settings: AI › MCP servers" (M36, core's SETTING_PARTS).
    // "reset" finds About, where its button is.
    ...SETTINGS_SECTION_LIST.flatMap(({ key, label, icon }): MenuCommand[] => [
      {
        id: `settings-${key}`,
        label: `Settings: ${label}`,
        group: "Settings",
        icon,
        keywords: key === "about" ? ["preferences", "version", "reset", "factory reset"] : ["preferences"],
        run: () => void navigate({ to: "/settings", search: settingsSearch(key) }),
      },
      // A part that's for a model isn't there while AI is off: AI's Memories, Skills and MCP servers.
      ...partsOf(key, connections)
        .filter((part) => ai || !isListSection(key) || !isAiOnlyPart(key, part.key))
        .map(
          (part): MenuCommand => ({
            id: `settings-${key}-${part.key}`,
            label: `Settings: ${label} › ${part.label}`,
            group: "Settings",
            icon,
            keywords: ["preferences", part.key],
            run: () => void navigate({ to: "/settings", search: partSearch(key, part.key) }),
          }),
        ),
    ]),
    // The file itself, in this computer's editor. Only where sluis can open one; the page says where the file is elsewhere.
    ...(canOpenFile
      ? [
          {
            id: "open-settings-file",
            label: "Open settings.jsonc",
            group: "Settings",
            icon: FileJson,
            keywords: ["preferences", "file", "json", "editor", "edit", "text"],
            run: () => void api.openSettingsFile().catch((error: unknown) => toast.add({ type: "error", title: "settings.jsonc didn't open", description: errorMessage(error), timeout: 0, priority: "high" })),
          } satisfies MenuCommand,
        ]
      : []),
    // My variables' file, the same way (PLAN.md M38).
    ...(canOpenFile
      ? [
          {
            id: "open-variables-file",
            label: "Open variables.jsonc",
            group: "Settings",
            icon: FileJson,
            keywords: ["variable", "file", "json", "editor", "edit", "text"],
            run: () => void api.openVariablesFile().catch((error: unknown) => toast.add({ type: "error", title: "variables.jsonc didn't open", description: errorMessage(error), timeout: 0, priority: "high" })),
          } satisfies MenuCommand,
        ]
      : []),
    // The memories' file, the same way: what the agent knows and the fields' memories, to edit as text.
    ...(canOpenMemories
      ? [
          {
            id: "open-memories-file",
            label: "Open memories.jsonc",
            group: "Memories",
            icon: FileJson,
            keywords: ["memory", "memories", "knowledge", "remember", "file", "json", "editor", "edit", "text"],
            run: () => void api.openMemoriesFile().catch((error: unknown) => toast.add({ type: "error", title: "memories.jsonc didn't open", description: errorMessage(error), timeout: 0, priority: "high" })),
          } satisfies MenuCommand,
        ]
      : []),
    { id: "whats-new", label: "What's new", group: "Updates", icon: Sparkles, keywords: ["release notes", "changelog", "version", "changes"], run: showWhatsNew },
    // The menu closes first; the screenshot waits until it's gone (lib/screenshot.ts).
    { id: "report-bug", label: "Report a bug", group: "Help", icon: Bug, keywords: ["bug", "issue", "problem", "broken", "error", "feedback", "github", "screenshot"], run: startBugReport },
    ...(updates && report && report.state !== "off"
      ? [
          report.state === "ready"
            ? {
                id: "restart-to-update",
                label: "Restart to update",
                group: "Updates",
                icon: RotateCw,
                keywords: ["update", "upgrade", "new version", report.version],
                run: () => void updates.restart().catch((error: unknown) => toast.add({ type: "error", title: "sluis didn't restart", description: errorMessage(error), timeout: 0, priority: "high" })),
              }
            : {
                id: "check-for-updates",
                label: "Check for updates",
                group: "Updates",
                icon: CircleFadingArrowUp,
                keywords: ["update", "upgrade", "new version", "version"],
                // About says how it goes.
                run: () => {
                  void navigate({ to: "/settings", search: { section: "about" } });
                  void updates.look().catch(() => undefined);
                },
                ...(canLook(report) ? {} : { disabled: report.state === "looking" ? "Looking now" : report.state === "downloading" ? "Downloading" : "Restarting" }),
              },
        ]
      : []),
  ];
  // A page's shortcut runs its command, from anywhere: also from this menu, which it closes, and from a field.
  const openPage = current ? VIEWS[current].page : SHORTCUT_PAGES.find((page) => pathname === `/${page}`);
  useShortcut(SHORTCUT_PAGES, (page) => {
    const command = allCommands.find((one) => one.shortcut === page);
    if (!command || (!open && document.querySelector(DIALOG))) return false;
    // The keys of the page that's open leave it for the start page, as a click on its icon in the menu does.
    run(page === openPage ? () => void navigate({ to: "/" }) : command.run)();
    return true;
  });
  const search = useCommandSearch(text, allCommands);
  const { commands, words, typedId } = search;
  const viewType = current ?? "list";
  const filterView = () => {
    const next = cleanQuery({ ...query, text: words });
    void navigate({
      to: "/views/$type",
      params: { type: viewType },
      // From a view, its other settings stay; from the activity, the list opens.
      search: (previous: Record<string, unknown>) => {
        const { query: _query, ...rest } = current ? previous : rememberedTools(viewType);
        return Object.keys(next).length > 0 ? { ...rest, query: next } : rest;
      },
    });
  };

  const results = search.items;
  // From two letters on, as the items are.
  // What's for a model isn't found while AI is off.
  const settings = words.length >= 2 ? (searchSettings(settingsList, words) as SettingId[]).filter((id) => isRow(id) && !isOfNoConnection(id, settingsView) && (ai || !isAiOnlySetting(id))).slice(0, SETTING_RESULTS) : [];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-keyshortcuts={shortcutAria(shortcuts.search, isMac())}
        className="flex h-9 w-full min-w-0 flex-1 items-center gap-2 rounded-md border bg-background px-2.5 text-sm text-muted-foreground shadow-xs outline-none hover:bg-accent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:max-w-sm md:max-w-none title-bar:h-6 title-bar:gap-1.5 title-bar:px-2 title-bar:text-xs title-bar:shadow-none"
      >
        <Search className="size-4 shrink-0 title-bar:size-3.5" />
        <span className="min-w-0 flex-1 truncate text-left">Search or run a command</span>
        {/* The first of its shortcuts; the field has room for one. */}
        {shortcuts.search.length > 0 && (
          <kbd className="pointer-events-none hidden h-5 items-center rounded border bg-muted px-1.5 font-mono text-[11px] font-medium sm:inline-flex title-bar:h-4 title-bar:px-1 title-bar:text-[10px]">
            {shortcutWords(shortcuts.search.slice(0, 1), isMac())}
          </kbd>
        )}
      </button>

      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent className="top-[20%] translate-y-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton={false}>
          <DialogHeader className="sr-only">
            <DialogTitle>Search or run a command</DialogTitle>
            <DialogDescription>Find work items in your tools, open a view{ai ? ", create an item or ask the agent" : " or create an item"}.</DialogDescription>
          </DialogHeader>
          <Command
            shouldFilter={false}
            loop
            className="**:data-[slot=command-input-wrapper]:h-12 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-2 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2"
          >
            <CommandInput value={text} onValueChange={setText} placeholder="Search titles, descriptions and ids, or type a command" aria-label="Search or run a command" />
            <CommandList className="max-h-[min(26rem,60vh)]">
              <CommandEmpty>{search.searching ? "Searching…" : "Nothing matches. Try other words, or an id such as SHOP-14."}</CommandEmpty>

              {typedId && (
                <CommandGroup heading="Item">
                  <CommandItem value={`open-${typedId}`} onSelect={run(() => select(typedId))}>
                    <Search />
                    Open {displayIdOf(typedId)}
                  </CommandItem>
                </CommandGroup>
              )}

              {GROUPS.map((group) => {
                const inGroup = commands.filter((command) => command.group === group);
                if (inGroup.length === 0) return null;
                return (
                  <CommandGroup key={group} heading={group}>
                    {inGroup.map((command) => {
                      const keys = command.shortcut ? shortcuts[command.shortcut] : [];
                      return (
                        <CommandItem key={command.id} value={command.id} disabled={!!command.disabled} onSelect={run(command.run)} aria-keyshortcuts={shortcutAria(keys, isMac())}>
                          <command.icon />
                          {command.label}
                          {command.disabled && <CommandShortcut className="tracking-normal">{command.disabled}</CommandShortcut>}
                          {command.id === `view-${current}` || (command.id === "activity" && onActivity) ? (
                            <CommandShortcut className="tracking-normal">Open now</CommandShortcut>
                          ) : (
                            // To the eye only: a screen reader has them from aria-keyshortcuts, not as part of the command's name.
                            !command.disabled &&
                            keys.length > 0 && (
                              <CommandShortcut aria-hidden className="tracking-normal">
                                {shortcutWords(keys, isMac())}
                              </CommandShortcut>
                            )
                          )}
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                );
              })}

              {words && (
                <CommandGroup heading="Search">
                  <CommandItem value="filter-view" onSelect={run(filterView)}>
                    <Filter />
                    <Quoted before={`Filter the ${VIEWS[viewType].label.toLowerCase()} by`} text={words} />
                  </CommandItem>
                  {ai && (
                    <CommandItem value="ask-agent" onSelect={run(() => ask(words))}>
                      <Bot />
                      <Quoted before="Ask the agent" text={words} />
                    </CommandItem>
                  )}
                </CommandGroup>
              )}

              {results.length > 0 && (
                <CommandGroup heading={search.truncated ? `Items, the first ${RESULTS}` : "Items"}>
                  {results.map((item) => (
                    <ItemResult key={item.id} item={item} onSelect={run(() => select(item.id))} />
                  ))}
                </CommandGroup>
              )}
              {settings.length > 0 && (
                <CommandGroup heading="In Settings">
                  {settings.map((id) => {
                    return (
                      <CommandItem key={id} value={`setting-${id}`} onSelect={run(() => void navigate({ to: "/settings", search: settingsSearch(settingSection(id), id) }))}>
                        <SlidersHorizontal />
                        <span className="min-w-0 flex-1 truncate">{settingOfId(id, settingsList).title}</span>
                        {/* Where it is, as the page's headings and the file's say it: "AI › MCP servers". */}
                        <CommandShortcut className="tracking-normal">{settingPlaceWords(id, connectionTitles)}</CommandShortcut>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}
              {!words && <p className="px-4 pt-1 pb-3 text-xs text-muted-foreground">Type for every other command, such as Sync now or Report a bug.</p>}
              {search.searching && results.length === 0 && (
                <p role="status" className="flex items-center gap-1.5 px-4 py-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
                  Searching items…
                </p>
              )}
              {search.problem && (
                <p role="alert" className="px-4 py-2 text-xs text-destructive">
                  Couldn't search the items. {search.problem}
                </p>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>

      <NewItemDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

/** `Filter the list by “checkout”`, with the words cut short when they're long. */
function Quoted({ before, text }: { before: string; text: string }): ReactNode {
  return (
    <span className="min-w-0 truncate">
      {before} <span className="font-medium">“{text}”</span>
    </span>
  );
}

function ItemResult({ item, onSelect }: { item: ViewItem; onSelect: () => void }) {
  // Whose the item is, while items of more than one tool or of two connections of one are found together (PLAN.md M40).
  const whose = useWhoseItem()(item);
  return (
    <CommandItem value={`item-${item.id}`} onSelect={onSelect}>
      <ItemTypeIcon item={item} />
      <span className="shrink-0 font-mono text-xs text-muted-foreground">{shownId(item)}</span>
      <span className="min-w-0 flex-1 truncate">{item.title}</span>
      {whose && <CommandShortcut className="tracking-normal">{whose}</CommandShortcut>}
    </CommandItem>
  );
}
