/**
 * The connections on the settings page (PLAN.md milestones 24 and 28; GitHub: M34; by name:
 * M40): a list of the ones that are configured, a row each with what it's shown as, its tool
 * where the title doesn't say, where it is, its projects and how it's doing. A connection is
 * configured once settings.jsonc has a line of it: a tool that has none isn't here. The list's
 * last row is always New connection, which makes one of the tool I pick (add-connection.tsx).
 * What it made is above it, unfolded, while the list shows, and takes its place among the
 * others the next time.
 *
 * A row unfolds in place, as an MCP server's does: its settings, each a row that saves by itself
 * (setting-row.tsx), and Remove connection. It's folded until I click it, or until the address
 * names it or one of its settings, as a search result and a message do.
 *
 * No token is here: a row names a secret, and the token itself goes in under Secrets, never to
 * be shown again. Setting a connection changes nothing in Jira, Azure DevOps or GitHub; it only
 * starts a read. "Remove connection" takes every line of it out of settings.jsonc, after
 * asking: the connection's and its part of the mapping, since field ids chosen for one site
 * are wrong for another. Its secrets stay saved.
 *
 * One written outside the app waits for my yes. Several of a tool are read side by side
 * (PLAN.md M40); one of a site another connection is of already shows here as not read.
 */
import {
  connectedOf,
  connectionNameOf,
  connectionNeeds,
  connectionsIn,
  placeOfConnection,
  sameSiteTwice,
  hasTokenSetting,
  listWords,
  SOURCE_LABELS,
  tokenSecretOf,
  TOOLS,
  unfinishedConnections,
  type Connected,
  type ConnectionRef,
  type SecretView,
  type SettingList,
  type SettingsValues,
} from "@planner/core";
import { useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { NewConnectionRow } from "@/components/add-connection";
import { Problem } from "@/components/item-actions";
import { Setting } from "@/components/setting";
import { SecretsLink } from "@/components/setting-row";
import { Note } from "@/components/settings-part";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/format";
import { useChangeSettings, useSecrets, useSettings } from "@/lib/queries";
import { configuredConnections, connectionSettings, everyLineOf, listOf, valuesOf } from "@/lib/setting-rows";
import { ANCHOR, partAnchor } from "@/lib/settings-sections";

/** "Connected", "Read-only", or what's still missing, also when only a token was given. The secrets are left out of it until they're read. */
function stateWords(ref: ConnectionRef, values: SettingsValues, secrets: SecretView[] | undefined): { label: string; detail: string; connected: boolean } {
  const { tool, title: name } = ref;
  const connection = placeOfConnection(values, ref);
  if (!connection) {
    // Begun and not finished: what it still needs, in the words the rest of sluis says it with.
    const unfinished = unfinishedConnections(values).find((sentence) => sentence.startsWith(`${name} isn't connected yet`));
    if (unfinished) return { label: "Not connected", detail: unfinished, connected: false };
    // Not begun, yet a token is saved for it (given first, or left by a connection that was removed): a token alone connects nothing, so say what does.
    const tokenSaved = secrets?.some((secret) => secret.saved && (["read", "write"] as const).some((token) => tokenSecretOf(values, ref, token)?.name === secret.name)) ?? false;
    const needs = connectionNeeds(values, ref);
    return {
      label: "Not connected",
      detail: tokenSaved ? `Nothing is read from it. A token is saved, but it still needs ${listWords(needs)}: fill ${needs.length === 1 ? "it" : "them"} in here.` : "Nothing is read from it.",
      connected: false,
    };
  }
  const projects = `${connection.projects.length === 1 ? "Project" : "Projects"} ${connection.projects.join(", ")}`;
  // What I do in the app that changes its items: no delete where sluis offers none (a GitHub issue; PLAN.md M34, choice 5).
  const changedBy = TOOLS[tool].delete.offered ? "save, drag, create, delete or apply" : "save, drag, create or apply";
  if (!secrets) return { label: "Connected", detail: `${projects}.`, connected: true };
  const saved = (token: "read" | "write") => {
    const named = tokenSecretOf(values, ref, token);
    return secrets.some((secret) => secret.saved && secret.name === named?.name && secret.use === token);
  };
  if (!saved("read")) return { label: "No read token", detail: `${projects}. Nothing can be read until the secret its read token names is saved.`, connected: false };
  // A tool whose items sluis can't change yet has no write token to save.
  if (!hasTokenSetting(tool, "write")) return { label: "Read-only", detail: `${projects}. Read by the sync. Changing ${name}'s items from the app isn't built yet.`, connected: true };
  return saved("write")
    ? { label: "Connected", detail: `${projects}. Read by the sync, and changed when you ${changedBy}.`, connected: true }
    : { label: "Read-only", detail: `${projects}. Read by the sync. Without a write token the app can't change its items.`, connected: true };
}

/**
 * A connection that isn't read whatever its lines say: one that waits for my yes, or one of a
 * site another connection is of already (PLAN.md M40, choice 4). Undefined for one that's read
 * as its lines have it.
 */
function notRead(connection: ConnectionRef, values: SettingsValues): { label: string; detail: string; connected: boolean } | undefined {
  const counting = connectionsIn(values);
  if (!counting.some((one) => one.name === connection.name)) {
    return { label: "Waits for your yes", detail: "It was added in settings.jsonc, outside sluis. Nothing is read from it until you've said yes to it, at the top of Settings.", connected: false };
  }
  const twice = sameSiteTwice(values, counting).find((one) => one.name === connection.name);
  return twice ? { label: "Not read", detail: twice.refusal, connected: false } : undefined;
}

/** Where a connection is, in the few words that tell one site from another. */
function siteOf(one: Connected): string {
  switch (one.tool) {
    case "jira":
      return one.baseUrl.replace(/^https?:\/\//, "");
    case "azure-devops":
      return `dev.azure.com/${one.org}`;
    case "github":
      return "github.com";
  }
}

/** A row's second line: where it is and what's read there, or what it still needs before anything is. */
function placeWords(ref: ConnectionRef, values: SettingsValues): string {
  const one = connectedOf(values).find((connected) => connected.name === ref.name);
  if (one) return `${siteOf(one)} · ${one.projects.join(", ")}`;
  const needs = connectionNeeds(values, ref);
  return needs.length > 0 ? `Still needs ${listWords(needs)}` : "";
}

function Connection({ connection, values, list, changed, named, added }: { connection: ConnectionRef; values: SettingsValues; list: SettingList; changed: (id: string) => boolean; named: boolean; added: boolean }) {
  const { tool, name, title } = connection;
  const ids = connectionSettings(name, list);
  const secrets = useSecrets().data?.secrets;
  const state = notRead(connection, values) ?? stateWords(connection, values, secrets);
  const [open, setOpen] = useState(named || added);
  // The address names it, or a setting of it: it unfolds, and stays as I leave it after that.
  useEffect(() => {
    if (named) setOpen(true);
  }, [named]);
  // One I just added has the focus, which was on the tool I picked for it.
  const head = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (added) head.current?.focus({ preventScroll: true });
  }, [added]);
  const [confirming, setConfirming] = useState(false);
  const remove = useChangeSettings();
  // What goes with the connection: its own settings, and its part of the mapping.
  const all = everyLineOf(name, list);
  // Something to take out: a line of the file that's this connection's.
  const removable = all.some(changed);
  const panel = useId();

  return (
    <li className="border-b">
      <section id={partAnchor("connections", name)} {...{ [ANCHOR]: "" }} aria-label={title}>
        <button
          ref={head}
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          className={cn("flex w-full items-center gap-2 py-2.5 pr-4 pl-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset", open && "bg-muted/50")}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-baseline gap-2">
              <span className="truncate text-sm font-medium">{title}</span>
              {/* Which tool it's of, where its title doesn't say. */}
              {title !== SOURCE_LABELS[tool] && <span className="shrink-0 text-xs text-muted-foreground">{SOURCE_LABELS[tool]}</span>}
            </span>
            <span className="truncate text-xs text-muted-foreground">{placeWords(connection, values)}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-sm">
            <span aria-hidden className={cn("size-2 rounded-full", state.connected ? "bg-emerald-500" : "bg-amber-500")} />
            {state.label}
          </span>
        </button>
        {open && (
          <div id={panel} className="flex flex-col gap-4 border-t py-4 pr-4 pl-4">
            <p className="pl-4 text-sm text-muted-foreground">{state.detail}</p>
            {ids.map((id) => (
              <Setting key={id} id={id} />
            ))}
            {removable && !confirming && (
              <div className="pl-1">
                <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirming(true)}>
                  Remove connection
                </Button>
              </div>
            )}
            {removable && confirming && (
              <div role="group" aria-label="Remove this connection?" className="flex flex-col gap-2 pl-4 text-sm">
                <p>
                  Remove {title}? Its settings and its mapping go with it, and what was read from it stays until the next full sync. Its tokens stay saved: take those away
                  under <SecretsLink>Secrets</SecretsLink>.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate({ reset: all }, { onSuccess: () => setConfirming(false) })}>
                    {remove.isPending ? "Removing…" : "Remove"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={remove.isPending} onClick={() => setConfirming(false)}>
                    Keep
                  </Button>
                </div>
              </div>
            )}
            <Problem text={remove.isError ? errorMessage(remove.error) : null} />
          </div>
        )}
      </section>
    </li>
  );
}

export function ConnectionSettings() {
  const search = useSearch({ from: "/_site/settings" });
  const [added, setAdded] = useState<readonly string[]>([]);
  const settings = useSettings();
  const view = settings.data;
  if (!view) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the connections.")} />;
    return <Skeleton className="h-72" aria-label="Loading the connections" />;
  }
  const values = valuesOf(view);
  const list = listOf(view);
  const changed = (id: string) => view.from[id] === "file";
  const configured = configuredConnections(view);
  // One I just added is last, right above the row I added it with, and doesn't jump to its place among the others.
  const last = (name: string) => added.indexOf(name);
  const shown = [...configured].sort((a, b) => last(a.name) - last(b.name));
  const names = (name: string) => search.part === name || (search.setting?.startsWith("connections.") === true && connectionNameOf(search.setting) === name);
  return (
    <div className="flex flex-col gap-4">
      {view.sampleData && <Note>This sluis runs on sample data, so nothing here is read from or sent to a real tool. Connections you set are kept, and used once it runs on your own.</Note>}
      <ul aria-label="Your connections" className="overflow-hidden rounded-lg border">
        {shown.map((connection) => (
          <Connection key={connection.name} connection={connection} values={values} list={list} changed={changed} named={names(connection.name)} added={added.includes(connection.name)} />
        ))}
        <NewConnectionRow onAdding={(name) => setAdded([...added.filter((one) => one !== name), name])} />
      </ul>
    </div>
  );
}
