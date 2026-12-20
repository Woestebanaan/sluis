/**
 * The start page at `/` (PLAN.md section 15, "The start page and the pages' shortcuts"): what
 * shows when sluis starts and when no page is open, as VS Code's empty window does. The app's
 * mark, faint, and under it a few things to do next, each with the keys that do it. What they
 * are follows how far I am: nothing connected, each tool to connect with what it needs; a tool
 * without its read token, that token; and then the pages, the command menu, and what isn't set up
 * yet (a board to switch on, the agent).
 */
import { connectedTools, SOURCE_LABELS, SOURCE_SLOT, tokenSecretOf, type Shortcut, type Source } from "@planner/core";
import { useNavigate } from "@tanstack/react-router";
import { Bot, ChartGantt, KeyRound, List, Network, Plug, Search, Shuffle, SquareKanban, type LucideIcon } from "lucide-react";
import { openCommandMenu } from "@/components/command-menu";
import { KeyCaps } from "@/components/key-caps";
import { MarkLine } from "@/components/logo";
import { useAskAgent } from "@/lib/ask-agent";
import { pageOfView, usePageShortcuts } from "@/lib/page-shortcuts";
import { useAiOn, useMeta, useSecrets, useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";
import { partSearch, settingsSearch } from "@/lib/settings-sections";
import { rememberedFilters, rememberedTools, VIEW_LABELS, type ViewType } from "@/lib/view-spec";

/** The tools in Settings' order, each with what connecting it takes. */
const TOOLS: { tool: Source; needs: string }[] = [
  { tool: "azure-devops", needs: "Organization, project, token" },
  { tool: "github", needs: "Project, token" },
  { tool: "jira", needs: "Address, email, project, token" },
];

const VIEWS: { view: ViewType; icon: LucideIcon }[] = [
  { view: "graph", icon: Network },
  { view: "board", icon: SquareKanban },
  { view: "list", icon: List },
  { view: "plan", icon: ChartGantt },
];

/** The command menu's own keys, which aren't a setting. */
const COMMANDS: Shortcut = { modifiers: ["mod"], key: "k" };

interface Row {
  id: string;
  icon: LucideIcon;
  label: string;
  /** At its end: its keys, or a few words. */
  shortcut?: Shortcut | undefined;
  note?: string;
  run: () => void;
}

/** What to say above the rows, and the rows. Nothing until the settings are read: the page doesn't show one state and then another. */
function useNextSteps(): { words: string; rows: Row[] } | undefined {
  const navigate = useNavigate();
  const { data: settings } = useSettings();
  const { data: meta } = useMeta();
  const secrets = useSecrets().data?.secrets;
  const shortcuts = usePageShortcuts();
  const ai = useAiOn();
  const { showAgent } = useAskAgent();
  if (!settings || !meta || !secrets) return undefined;

  const values = valuesOf(settings);
  const connections = connectedTools(values);
  const connected = TOOLS.map(({ tool }) => tool).filter((tool) => connections[SOURCE_SLOT[tool]]);
  const toConnection = (tool: Source) => void navigate({ to: "/settings", search: partSearch("connections", SOURCE_SLOT[tool]) });
  const commands: Row = { id: "commands", icon: Search, label: "Search or run a command", shortcut: COMMANDS, run: openCommandMenu };

  if (!settings.sampleData && connected.length === 0) {
    return {
      words: "Connect a tool to see its work here. Name a project and save a token that can read it: the first read starts by itself.",
      rows: [...TOOLS.map(({ tool, needs }): Row => ({ id: tool, icon: Plug, label: `Connect ${SOURCE_LABELS[tool]}`, note: needs, run: () => toConnection(tool) })), commands],
    };
  }

  const withoutToken = settings.sampleData ? [] : connected.filter((tool) => !secrets.some((secret) => secret.saved && secret.use === "read" && secret.name === tokenSecretOf(values, tool, "read")?.name));
  const tokens = withoutToken.map((tool): Row => ({ id: `token-${tool}`, icon: KeyRound, label: `Save ${SOURCE_LABELS[tool]}'s read token`, note: "To read its items", run: () => toConnection(tool) }));
  if (tokens.length > 0 && tokens.length === connected.length) return { words: "One step left: sluis reads nothing until it has a token.", rows: [...tokens, commands] };

  // Jira's and Azure DevOps's boards are each switched on; a GitHub Project's is read with it.
  const noBoard = !connections.github && values["mapping.jira.boards"].length === 0 && values["mapping.azureDevOps.boards"].length === 0;
  const view = ({ view: type, icon }: (typeof VIEWS)[number]): Row => ({
    id: type,
    icon,
    label: `Open ${type === "plan" ? VIEW_LABELS[type] : `the ${VIEW_LABELS[type].toLowerCase()}`}`,
    shortcut: shortcuts[pageOfView(type)],
    // As the menu opens it: with my filters, and the view's own tools as I left them.
    run: () => {
      const query = rememberedFilters();
      void navigate({ to: "/views/$type", params: { type }, search: { ...rememberedTools(type), ...(Object.keys(query).length > 0 ? { query } : {}) } });
    },
  });
  return {
    words: meta.projects.length === 0 ? "The first read is under way. Your items show up as they come in." : "",
    rows: [
      ...tokens,
      ...VIEWS.map(view),
      commands,
      ...(noBoard ? [{ id: "boards", icon: Shuffle, label: "Switch on a board", note: "For the Board view", run: () => void navigate({ to: "/settings", search: settingsSearch("mapping") }) }] : []),
      ai
        ? { id: "agent", icon: Bot, label: "Ask the agent", note: "It drafts, you apply", run: showAgent }
        : { id: "agent", icon: Bot, label: "Set up the agent", note: "Needs a chat model", run: () => void navigate({ to: "/settings", search: partSearch("ai", "chat") }) },
    ],
  };
}

export function StartPage() {
  const next = useNextSteps();
  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto">
      <div className="m-auto flex w-full max-w-md flex-col items-center gap-10 px-6 py-8">
        <h1 className="sr-only">Start</h1>
        <MarkLine className="w-[min(18rem,70%)] max-h-[38vh] opacity-[0.07]" />
        {next && (
          <div className="flex w-full flex-col gap-4">
            {next.words && <p className="text-center text-sm text-balance text-muted-foreground">{next.words}</p>}
            <ul className="flex w-full flex-col gap-0.5">
              {next.rows.map(({ id, icon: Icon, label, shortcut, note, run }) => (
                <li key={id}>
                  <button type="button" onClick={run} className="flex min-h-9 w-full items-center gap-3 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">{label}</span>
                    {shortcut ? <KeyCaps shortcut={shortcut} /> : note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
