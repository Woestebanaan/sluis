/**
 * Settings (/settings), from the gear at the bottom of the menu or the command menu (PLAN.md
 * section 15, and milestone 28). Every setting is a line of settings.jsonc in the data folder,
 * which holds only what I changed; the page is that file with words around it, and each row
 * saves by itself (setting-row.tsx). Its sections are listed down the left side, one showing at
 * a time, and the section is in the address (?section=ai), so a message that says where to set
 * something can link straight there. On a narrow window the list lies across the top instead.
 *
 * Above the sections:
 * - A search: what's typed is looked for in every setting's title, id and description (core's
 *   settings-search.ts) and in the sections' own names, and what's found shows in place of the
 *   section. A setting found is a link to its section and its row (?setting=jira.projects),
 *   which comes into view and is marked for a moment. Escape, or the cross, brings the section back.
 * - Changed: shows, in place of the section, every setting whose value is from the file, by
 *   section, each with its Reset.
 * - Open settings.jsonc, where sluis can open a file (the desktop app); elsewhere the file's path.
 *
 * And above the section, when they apply: the settings whose line was changed outside sluis and
 * that decide where a token is sent or what a change of mine writes, which aren't used until I
 * say so here; and what's wrong in the file, each with its line.
 *
 * - Connections: Jira and Azure DevOps with their projects, and which secrets hold their tokens
 *   (connection-settings.tsx).
 * - Secrets: the tokens and keys by name, which a setting names as ${secret:name}
 *   (secret-settings.tsx).
 * - Mapping: which of each tool's fields mean what, and which boards are read
 *   (mapping-settings.tsx). The worker finds most of it; this is where it's changed.
 * - AI: whether it's on (off until I turn it on, and then with a chat model), the chat and
 *   embeddings models, and whether duplicate detection runs (ai-settings.tsx). Its icon is the agent's own.
 * - Planning: how the critical path counts days.
 * - Notifications: which kinds sluis tells me about, as the system's own notifications, and
 *   whether a comment's first words show (notification-settings.tsx; M27, step 8).
 * - Background jobs: the worker's jobs with when they run, how they're doing and Run now
 *   (job-settings.tsx).
 * - About: which version of sluis this page is: the release, its commit and when it was built
 *   (vite.config.ts); in the app's own window, whose shell does the updating, also Check for
 *   updates (or Restart to update) beside the version with how updates are going below it, and
 *   Look for new versions, when sluis looks (update-settings.tsx; M27, step 9d).
 * - Reset: clears what sluis keeps, the parts I pick or all of it, and starts it again
 *   (reset-settings.tsx). Listed only in the desktop app, whose api has the reset route.
 */
import { matchesSearch, searchSettings, SETTINGS, type SettingId, type SettingsView } from "@planner/core";
import { useMutation } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { Bell, Bot, ChartGantt, FileJson, Info, KeyRound, PencilLine, Plug, RotateCcw, Search, Shuffle, Timer, X, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { AiSettings } from "@/components/ai-settings";
import { ConnectionSettings } from "@/components/connection-settings";
import { Problem } from "@/components/item-actions";
import { JobSettings } from "@/components/job-settings";
import { MappingSettings } from "@/components/mapping-settings";
import { NotificationSettings } from "@/components/notification-settings";
import { ResetSettings } from "@/components/reset-settings";
import { SecretSettings } from "@/components/secret-settings";
import { Setting } from "@/components/setting";
import { MarkedSetting } from "@/components/setting-row";
import { UpdateModeRow, VersionWithUpdates } from "@/components/update-settings";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/toggle";
import { api, ApiError } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { useChangeSettings, useConfirmSettings, useResetStatus, useSettings } from "@/lib/queries";
import { changedBySection, fileProblems, putBack, waitingSettings } from "@/lib/setting-rows";

/** The sections, in the order of the list. The first shows when the address names none. */
export const SETTINGS_SECTIONS = ["connections", "secrets", "mapping", "ai", "planning", "notifications", "jobs", "about", "reset"] as const;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

interface Section {
  label: string;
  icon: LucideIcon;
  title: string;
  description?: string;
  /** More words the search finds the section by, for what it holds that isn't in the list of settings. */
  words?: string;
  content: () => ReactNode;
}

const SECTIONS: Record<SettingsSection, Section> = {
  connections: {
    label: "Connections",
    icon: Plug,
    title: "Connections",
    description: "Where sluis reads your work, and which secrets hold the tokens it does that with. A token itself is saved under Secrets, never here. Setting a connection changes nothing in Jira or Azure DevOps.",
    content: () => <ConnectionSettings />,
  },
  secrets: {
    label: "Secrets",
    icon: KeyRound,
    title: "Secrets",
    description: "The tokens and keys sluis keeps, each under a name. A setting says which one it uses by that name, so no setting ever holds a token. A secret is kept encrypted and never shown again. Saving one changes nothing in Jira or Azure DevOps.",
    words: "token tokens key keys password credentials PAT runs out expires",
    content: () => <SecretSettings />,
  },
  mapping: {
    label: "Mapping",
    icon: Shuffle,
    title: "Mapping",
    description: "Which of your tools' fields hold what, and which boards are read. sluis looks in a tool and fills this in before its first read; change it here when it guessed wrong. A change changes nothing in Jira or Azure DevOps, and reads everything again.",
    content: () => <MappingSettings />,
  },
  ai: {
    label: "AI",
    icon: Bot,
    title: "AI",
    description: "Whether sluis uses AI, and the models it asks: one for the agent, its writing and the duplicate judge, and one that compares meanings for duplicate detection. Off until you turn it on.",
    content: () => <AiSettings />,
  },
  planning: {
    label: "Planning",
    icon: ChartGantt,
    title: "Planning",
    description: "How the Planning view's critical path counts the room between two items.",
    content: () => <Setting id="planning.days" />,
  },
  notifications: {
    label: "Notifications",
    icon: Bell,
    title: "Notifications",
    description: "What sluis tells you about while it runs, as your system's own notifications. A click on one opens it in sluis. A notification only tells you: it changes nothing anywhere.",
    content: () => <NotificationSettings />,
  },
  jobs: {
    label: "Background jobs",
    icon: Timer,
    title: "Background jobs",
    description: "What the worker does on its own, and when. Every job only reads from Jira and Azure DevOps: none of them changes anything there.",
    content: () => <JobSettings />,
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

/** The sections by name, each with its icon, for the command menu's "Settings: …" commands. */
export const SETTINGS_SECTION_LIST = SETTINGS_SECTIONS.map((key) => ({ key, label: SECTIONS[key].label, icon: SECTIONS[key].icon }));

/** The address of a section, and of a setting's row in it: no `?section=` for the first, which shows by itself. */
export const settingsSearch = (key: SettingsSection, setting?: SettingId): { section?: SettingsSection; setting?: SettingId } => ({
  ...(key === SETTINGS_SECTIONS[0] ? {} : { section: key }),
  ...(setting ? { setting } : {}),
});

/** The section a setting's row is in. */
export const sectionOf = (id: SettingId): SettingsSection => SETTINGS[id].section;

/** A section's name, as the list beside the page has it. */
export const sectionLabel = (key: SettingsSection): string => SECTIONS[key].label;

export function SettingsPage() {
  const search = useSearch({ from: "/_site/settings" });
  const current = search.section ?? SETTINGS_SECTIONS[0];
  const section = SECTIONS[current];
  // Only the desktop app answers the reset route; elsewhere the section isn't listed, though its address still says why.
  const resetOffered = useResetStatus().isSuccess;
  const listed = SETTINGS_SECTIONS.filter((key) => key !== "reset" || resetOffered || current === "reset");
  const view = useSettings().data;
  const [typed, setTyped] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const query = typed.trim();
  /** A section or a setting was picked: it shows, and the search and the filter are over. */
  const showSection = () => {
    setTyped("");
    setOnlyChanged(false);
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">What sluis reads and asks, how it tells you, and what it does on its own.</p>
        </header>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox value={typed} onChange={setTyped} />
            <Toggle
              variant="outline"
              size="sm"
              className="h-9"
              pressed={onlyChanged}
              onPressedChange={setOnlyChanged}
              title="Shows only the settings you changed: the ones settings.jsonc has a line for"
            >
              <PencilLine />
              Changed
            </Toggle>
          </div>
          <SettingsFile view={view} />
        </div>
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-6">
          {/* Beside the section on a wide window, where it stays in sight while the section scrolls; across the top on a narrow one. */}
          <nav aria-label="Settings" className="-mx-1 shrink-0 overflow-x-auto px-1 md:sticky md:top-4 md:mx-0 md:w-48 md:overflow-visible md:px-0">
            <ul className="flex gap-1 md:flex-col">
              {listed.map((key) => {
                const { label, icon: Icon } = SECTIONS[key];
                const active = key === current;
                return (
                  <li key={key} className="shrink-0">
                    <Link
                      to="/settings"
                      // An item opened while here (from the command menu or the agent) stays open from section to section, which isn't a step to go back through.
                      search={(previous) => ({ ...previous, section: key === SETTINGS_SECTIONS[0] ? undefined : key, setting: undefined })}
                      replace
                      // The router marks a link current when the address is its own. Exactly: every section shares the path.
                      activeOptions={{ exact: true, includeSearch: true }}
                      aria-current={active ? "page" : undefined}
                      // A section picked while searching or filtering shows: the search is over.
                      onClick={showSection}
                      className={cn(
                        "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden />
                      {label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            {view && <WaitingSettings view={view} />}
            {view && <FileProblems view={view} />}
            <MarkedSetting value={search.setting}>
              {onlyChanged ? (
                <ChangedSettings view={view} query={query} />
              ) : query ? (
                <SearchResults query={query} listed={listed} onOpen={showSection} />
              ) : (
                <SettingsCard key={current} title={section.title} {...(section.description ? { description: section.description } : {})}>
                  {section.content()}
                </SettingsCard>
              )}
            </MarkedSetting>
          </div>
        </div>
      </div>
    </div>
  );
}

function SearchBox({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return (
    <InputGroup className="max-w-md">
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
 * The file itself: a button that opens it in this computer's editor, where sluis can do that
 * (the desktop app), and where it is otherwise, to copy.
 */
function SettingsFile({ view }: { view: SettingsView | undefined }) {
  const open = useMutation({ mutationFn: api.openSettingsFile });
  if (!view) return null;
  const words = "Every setting is a line of settings.jsonc, which holds only what you changed.";
  if (!view.canOpen) {
    return (
      <p className="text-xs text-muted-foreground">
        {words} It's at <code className="font-mono break-all select-all">{view.file}</code>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{words}</span>
        <Button type="button" variant="outline" size="sm" className="h-7" disabled={open.isPending} onClick={() => open.mutate()}>
          <FileJson />
          Open settings.jsonc
        </Button>
      </div>
      <Problem text={open.isError ? errorMessage(open.error) : null} />
    </div>
  );
}

/**
 * The settings whose line was changed outside sluis and isn't used yet: sluis asks first, since
 * each decides where a token is sent or what a change of mine writes. "Use it" says yes to what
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
          settings.jsonc was changed outside sluis, in an editor or by another program. {several ? "These settings decide" : "This setting decides"} where a token is sent or what a change of yours
          writes, so sluis asks before it uses what the file says now. Until you say so, what counted before stays in use.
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
    <SettingsCard title="Changed settings" description={description}>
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
    </SettingsCard>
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
    ({ section: _section, setting: _setting, ...rest }: { focus?: string | undefined; section?: SettingsSection | undefined; setting?: string | undefined }) => ({
      ...rest,
      section: key === SETTINGS_SECTIONS[0] ? undefined : key,
      setting,
    });
  const row = "flex flex-col gap-1 rounded-md px-3 py-2.5 outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50";
  return (
    <SettingsCard title="Search results" description={count === 0 ? `Nothing in Settings has "${query}". Try another word, or pick a section.` : `${count} ${count === 1 ? "place" : "places"} in Settings ${count === 1 ? "has" : "have"} "${query}".`}>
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
    </SettingsCard>
  );
}

/** A card with a heading, as a region named after it. */
function SettingsCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <Card className="gap-4 py-4">
        <CardHeader className="px-4">
          <CardTitle>
            <h2 id={id} className="text-base">
              {title}
            </h2>
          </CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="px-4">{children}</CardContent>
      </Card>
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
