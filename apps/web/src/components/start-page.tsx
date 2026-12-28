/**
 * The start page at `/` (PLAN.md section 15, "The start page and the pages' shortcuts"): what
 * shows when sluis starts and when no page is open. An island in a ruled sea behind it
 * (island-background.tsx), the app's icon in its corner, and at the bottom what to do next. What
 * isn't set up yet is a button each, by how far I am: nothing connected, each tool to connect
 * with what it needs; a tool without its read token, that token; and then a board to switch on
 * and the agent. Under them, once connected, a line with the pages and the command menu, each
 * with its keys.
 */
import { shortcutAria, SOURCE_LABELS, tokenSecretOf, TOOLS, type SettingsValues, type Shortcut, type Source, mappingLinesOf, connectedOf } from "@planner/core";
import { useNavigate } from "@tanstack/react-router";
import { Bot, KeyRound, Plug, Shuffle, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useAddConnection } from "@/components/add-connection";
import { openCommandMenu } from "@/components/command-menu";
import { IslandBackground } from "@/components/island-background";
import { KeyCaps } from "@/components/key-caps";
import { Logo } from "@/components/logo";
import { isMac } from "@/lib/keys";
import { useAiOn, useMeta, useSecrets, useSettings } from "@/lib/queries";
import { configuredConnections, valuesOf } from "@/lib/setting-rows";
import { partSearch, settingsSearch } from "@/lib/settings-sections";
import { useShortcuts } from "@/lib/shortcuts";
import { TOOLS_IN_SETTINGS } from "@/lib/tools-in-settings";
import { rememberedFilters, rememberedTools, VIEW_TYPES, VIEWS, type ViewType } from "@/lib/view-spec";

/** Whether a connection reads a board: Jira's and Azure DevOps's are each switched on in its mapping, a GitHub Project's is read with it. */
const BOARD_READ: Record<Source, (values: SettingsValues, name: string) => boolean> = {
  jira: (values, name) => (mappingLinesOf(values, { name, tool: "jira" }).boards ?? []).length > 0,
  "azure-devops": (values, name) => (mappingLinesOf(values, { name, tool: "azure-devops" }).boards ?? []).length > 0,
  github: () => true,
};

/** Something that isn't set up yet, and what it takes in a few words. */
interface Setup {
  id: string;
  icon: LucideIcon;
  label: string;
  note: string;
  run: () => void;
}

/** A place to go, and its keys unless I took them off it. */
interface Hint {
  id: string;
  label: string;
  shortcuts: readonly Shortcut[];
  run: () => void;
}

/** What to say, what to set up, and where to go. Nothing until the settings are read: the page doesn't show one state and then another. */
function useNextSteps(): { words: string; setup: Setup[]; hints: Hint[] } | undefined {
  const navigate = useNavigate();
  const { data: settings } = useSettings();
  const { data: meta } = useMeta();
  const secrets = useSecrets().data?.secrets;
  const shortcuts = useShortcuts();
  const ai = useAiOn();
  const { add } = useAddConnection();
  if (!settings || !meta || !secrets) return undefined;

  const values = valuesOf(settings);
  // The connections that are read, each of them: several can be of one tool (PLAN.md M40).
  const connected = connectedOf(values);
  // A connection is the entry of Connections under its name. A tool that has none gets one, as New connection makes it; when that's refused, the
  // page it goes to says what's wrong with the file.
  const toPart = (name: string) => void navigate({ to: "/settings", search: partSearch("connections", name) });
  const toConnection = (tool: Source) => {
    const begun = configuredConnections(settings).find((one) => one.tool === tool);
    if (begun) toPart(begun.name);
    else add(tool, { onSuccess: toPart, onError: () => void navigate({ to: "/settings" }) });
  };
  const commands: Hint = { id: "commands", label: "Search or run a command", shortcuts: shortcuts.search, run: openCommandMenu };

  if (!settings.sampleData && connected.length === 0) {
    return {
      words: "Connect a tool to see its work here. Name a project and save a token that can read it: the first read starts by itself.",
      setup: TOOLS_IN_SETTINGS.map((tool) => ({ id: tool, icon: Plug, label: `Connect ${SOURCE_LABELS[tool]}`, note: TOOLS[tool].words.connectionNeeds, run: () => toConnection(tool) })),
      hints: [commands],
    };
  }

  const withoutToken = settings.sampleData ? [] : connected.filter((one) => !secrets.some((secret) => secret.saved && secret.use === "read" && secret.name === tokenSecretOf(values, one, "read")?.name));
  const tokens = withoutToken.map((one): Setup => ({ id: `token-${one.name}`, icon: KeyRound, label: `Save ${one.title}'s read token`, note: "To read its items", run: () => toPart(one.name) }));
  if (tokens.length > 0 && tokens.length === connected.length) return { words: "One step left: sluis reads nothing until it has a token.", setup: tokens, hints: [commands] };

  const noBoard = !connected.some((one) => BOARD_READ[one.tool](values, one.name));
  const view = (type: ViewType): Hint => ({
    id: type,
    label: VIEWS[type].label,
    shortcuts: shortcuts[VIEWS[type].page],
    // As the menu opens it: with my filters, and the view's own tools as I left them.
    run: () => {
      const query = rememberedFilters();
      void navigate({ to: "/views/$type", params: { type }, search: { ...rememberedTools(type), ...(Object.keys(query).length > 0 ? { query } : {}) } });
    },
  });
  return {
    words: meta.projects.length === 0 ? "The first read is under way. Your items show up as they come in." : "",
    setup: [
      ...tokens,
      ...(noBoard ? [{ id: "boards", icon: Shuffle, label: "Switch on a board", note: "For the Board view", run: () => void navigate({ to: "/settings", search: settingsSearch("mapping") }) }] : []),
      ...(ai ? [] : [{ id: "agent", icon: Bot, label: "Set up the agent", note: "Needs a chat model", run: () => void navigate({ to: "/settings", search: partSearch("ai", "chat") }) }]),
    ],
    hints: [...VIEW_TYPES.map(view), commands],
  };
}

export function StartPage() {
  const next = useNextSteps();
  // State, not a ref: the island is told once it's there.
  const [logo, setLogo] = useState<HTMLElement | null>(null);
  return (
    <div data-slot="start-page" className="relative flex min-h-0 flex-1 overflow-hidden">
      <h1 className="sr-only">Start</h1>
      <IslandBackground logo={logo} />
      <div aria-hidden data-slot="island-fades" className="pointer-events-none absolute inset-0" />
      {/* Above the fades, so its red is the same in both themes. Its corners are the icon's own, 240 of 1024, which the sea lines bend around. */}
      <span ref={setLogo} data-slot="start-logo" className="pointer-events-none absolute top-5 right-5 size-9 overflow-hidden rounded-[23.4375%]">
        <Logo className="size-full" />
      </span>
      {next && (
        // At the bottom; in a window too low for them they scroll.
        <div className="absolute inset-x-0 bottom-0 flex max-h-full flex-col items-center gap-[13px] overflow-y-auto px-6 pt-6 pb-[26px]">
          {/* On the page's own background, soft at its edges, as it can lie over the island. */}
          {next.words && <p className="max-w-md rounded-md bg-background px-3 py-1 shadow-[0_0_14px_10px_var(--background)] text-center text-sm text-balance text-muted-foreground">{next.words}</p>}
          {next.setup.length > 0 && (
            <ul aria-label="To set up" className="flex flex-wrap justify-center gap-2">
              {next.setup.map(({ id, icon: Icon, label, note, run }) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={run}
                    className="flex min-h-7 items-center gap-2 rounded-md border bg-background pr-[11px] pl-[9px] text-left text-[12.5px] font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-[#111] dark:hover:bg-accent"
                  >
                    <Icon className="size-[15px] shrink-0 text-muted-foreground" />
                    {label} <span className="font-normal text-muted-foreground">{note}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ul aria-label="Go to" className="flex flex-wrap justify-center gap-x-[22px] gap-y-2">
            {next.hints.map(({ id, label, shortcuts, run }) => (
              <li key={id}>
                <button
                  type="button"
                  onClick={run}
                  aria-keyshortcuts={shortcutAria(shortcuts, isMac())}
                  className="flex items-center gap-[7px] rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {/* With several, the first: the line has room for one. */}
                  {shortcuts[0] && (
                    <span aria-hidden className="contents">
                      <KeyCaps shortcut={shortcuts[0]} />
                    </span>
                  )}
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
