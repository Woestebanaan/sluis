/**
 * Settings (/settings), from the gear at the bottom of the menu or the command menu (PLAN.md
 * section 15). Its sections are listed down the left side, one showing at a time, and the section
 * is in the address (?section=ai), so a message that says where to set something can link
 * straight there. On a narrow window the list lies across the top instead.
 *
 * Above them is a search (PLAN.md milestone 28): what's typed is looked for in every setting's
 * title, id and description (core's settings-search.ts, over the list of settings) and in the
 * sections' own names, and what's found shows in place of the section, each a link to the
 * section it's set in. Escape, or the cross, brings the section back.
 *
 * - Connections: Jira and Azure DevOps with their projects and tokens (connection-settings.tsx).
 * - Secrets: the tokens and keys by name, which a setting names as ${secret:name}
 *   (secret-settings.tsx; M28).
 * - Mapping: which of each tool's fields mean what, and which boards are read
 *   (mapping-settings.tsx). The worker fills it in; this is where it's changed.
 * - AI: whether it's on (off until I turn it on, and then with a chat model), the chat and
 *   embeddings models, and whether duplicate detection runs (ai-settings.tsx). The models come
 *   from this page and nowhere else (PLAN.md milestone 24). Its icon is the agent's own.
 * - Planning: how the critical path counts days (lib/plan-settings.ts).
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
import { matchesSearch, searchSettings, SETTINGS, type SettingId } from "@planner/core";
import { Link, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { Bell, Bot, ChartGantt, Info, KeyRound, Plug, RotateCcw, Search, Shuffle, Timer, X, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { AiSettings } from "@/components/ai-settings";
import { ConnectionSettings } from "@/components/connection-settings";
import { JobSettings } from "@/components/job-settings";
import { MappingSettings } from "@/components/mapping-settings";
import { NotificationSettings } from "@/components/notification-settings";
import { ResetSettings } from "@/components/reset-settings";
import { SecretSettings } from "@/components/secret-settings";
import { UpdateModeRow, VersionWithUpdates } from "@/components/update-settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DAY_COUNT_LABELS, usePlanDays } from "@/lib/plan-settings";
import { dateTime } from "@/lib/format";
import { useResetStatus } from "@/lib/queries";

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
    description: "Where sluis reads your work, and the tokens it does that with. A token is kept encrypted and never shown again. Saving here changes nothing in Jira or Azure DevOps.",
    content: () => <ConnectionSettings />,
  },
  secrets: {
    label: "Secrets",
    icon: KeyRound,
    title: "Secrets",
    description: "The tokens and keys sluis keeps, each under a name. A setting says which one it uses by that name, so no setting ever holds a token. A secret is kept encrypted and never shown again. Saving one changes nothing in Jira or Azure DevOps.",
    words: "token tokens key keys password credentials PAT",
    content: () => <SecretSettings />,
  },
  mapping: {
    label: "Mapping",
    icon: Shuffle,
    title: "Mapping",
    description: "Which of your tools' fields hold what, and which boards are read. sluis looks in a tool and fills this in before its first read; change it here when it guessed wrong. Saving changes nothing in Jira or Azure DevOps, and reads everything again.",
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
    description: "How the Planning view's critical path counts the room between two items. Kept in this browser.",
    content: () => <PlanningSettings />,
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

/** The `?section=` of a section: none for the first, which shows by itself. */
export const settingsSearch = (key: SettingsSection): { section?: SettingsSection } => (key === SETTINGS_SECTIONS[0] ? {} : { section: key });

export function SettingsPage() {
  const search = useSearch({ from: "/_site/settings" });
  const current = search.section ?? SETTINGS_SECTIONS[0];
  const section = SECTIONS[current];
  // Only the desktop app answers the reset route; elsewhere the section isn't listed, though its address still says why.
  const resetOffered = useResetStatus().isSuccess;
  const listed = SETTINGS_SECTIONS.filter((key) => key !== "reset" || resetOffered || current === "reset");
  const [typed, setTyped] = useState("");
  const query = typed.trim();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">What sluis reads and asks, how it tells you, and what it does on its own.</p>
        </header>
        <SearchBox value={typed} onChange={setTyped} />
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
                      search={(previous) => ({ ...previous, section: key === SETTINGS_SECTIONS[0] ? undefined : key })}
                      replace
                      // The router marks a link current when the address is its own. Exactly: every section shares the path.
                      activeOptions={{ exact: true, includeSearch: true }}
                      aria-current={active ? "page" : undefined}
                      // A section picked while searching shows: the search is over.
                      onClick={() => setTyped("")}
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
          <div className="min-w-0 flex-1">
            {query ? (
              <SearchResults query={query} listed={listed} onOpen={() => setTyped("")} />
            ) : (
              <SettingsCard key={current} title={section.title} {...(section.description ? { description: section.description } : {})}>
                {section.content()}
              </SettingsCard>
            )}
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

/** Where a setting is set: its own section, and under Secrets for one that names a secret, where the token itself goes in. */
export const sectionOf = (id: SettingId): SettingsSection => (SETTINGS[id].secret ? "secrets" : SETTINGS[id].section);

/** A section's name, as the list beside the page has it. */
export const sectionLabel = (key: SettingsSection): string => SECTIONS[key].label;

/**
 * What a search finds, in place of the section: the sections whose own name or description has
 * the words, then the settings, best first. Each is a link to the section it's set in.
 */
function SearchResults({ query, listed, onOpen }: { query: string; listed: readonly SettingsSection[]; onOpen: () => void }) {
  const sections = listed.filter((key) => matchesSearch(`${SECTIONS[key].label} ${SECTIONS[key].title} ${SECTIONS[key].description ?? ""} ${SECTIONS[key].words ?? ""}`, query));
  const settings = searchSettings(SETTINGS, query);
  const count = sections.length + settings.length;
  const to = (key: SettingsSection) => (previous: { focus?: string | undefined }) => ({ ...previous, section: key === SETTINGS_SECTIONS[0] ? undefined : key });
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
                <Link to="/settings" search={to(section)} replace onClick={onOpen} className={row}>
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

/** Calendar days or working days, for the critical path (lib/plan-settings.ts). */
function PlanningSettings() {
  const [days, setDays] = usePlanDays();
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={id} className="text-sm">
          Count the critical path in
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={days}
          aria-labelledby={id}
          onValueChange={(value) => {
            if (value === "calendar" || value === "working") setDays(value);
          }}
        >
          {(["calendar", "working"] as const).map((option) => (
            <ToggleGroupItem key={option} value={option} className="px-3">
              {DAY_COUNT_LABELS[option]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <p className="text-sm text-muted-foreground">
        {days === "working"
          ? "Monday to Friday. An end on a weekend counts as the Friday before, a start as the Monday after. Holidays aren't known here, so they count as working days."
          : "Every day counts, weekends too: an item that ends on a Friday leaves two days of room before one that starts on the Monday."}
      </p>
    </div>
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
