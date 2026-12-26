/**
 * The connections on the settings page (PLAN.md milestones 24 and 28; GitHub: M34; by name:
 * M40): a box for each connection, with what it's shown as, where it is, which projects to
 * read, which secrets hold its tokens, and who I am in it. GitHub is github.com, so it has
 * Projects and no address. Every one is a setting, a row that saves by itself
 * (setting-row.tsx); a tool is connected once its address (or organization), the account's
 * email for Jira, and a project are set, and it's read once the secret its read token names
 * is saved.
 *
 * No token is here: a row names a secret, and the token itself goes in under Secrets, never to
 * be shown again. Setting a connection changes nothing in Jira, Azure DevOps or GitHub; it only
 * starts a read. "Remove connection" takes every line of it out of settings.jsonc, after
 * asking: the connection's and its part of the mapping, since field ids chosen for one site
 * are wrong for another. Its secrets stay saved.
 *
 * A box is one connection, under its name: each tool has one under the tool's own name until
 * the file has one of my own, which says its tool beside its title where the title doesn't.
 * One written outside the app waits for my yes. Several of a tool are read side by side
 * (PLAN.md M40); one of a site another connection is of already shows here as not read.
 */
import {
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
  type ConnectionRef,
  type SecretView,
  type SettingList,
  type SettingsValues,
} from "@planner/core";
import { useState } from "react";
import { Problem } from "@/components/item-actions";
import { Setting } from "@/components/setting";
import { SecretsLink } from "@/components/setting-row";
import { Note, SettingsPart } from "@/components/settings-part";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/format";
import { useChangeSettings, useSecrets, useSettings } from "@/lib/queries";
import { connectionSettings, everyLineOf, listOf, valuesOf } from "@/lib/setting-rows";
import { nothingConnected } from "@/lib/tools-in-settings";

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

function Connection({ connection, values, list, changed }: { connection: ConnectionRef; values: SettingsValues; list: SettingList; changed: (id: string) => boolean }) {
  const { tool, name, title } = connection;
  const ids = connectionSettings(name, list);
  const secrets = useSecrets().data?.secrets;
  const state = notRead(connection, values) ?? stateWords(connection, values, secrets);
  const [confirming, setConfirming] = useState(false);
  const remove = useChangeSettings();
  // What goes with the connection: its own settings, and its part of the mapping.
  const all = everyLineOf(name, list);
  // Something to take out: a line of the file that's this connection's.
  const removable = all.some(changed);
  // Which tool it's of, where its title doesn't say.
  const of = title === SOURCE_LABELS[tool] ? null : <Badge variant="outline">{SOURCE_LABELS[tool]}</Badge>;

  return (
    <SettingsPart
      section="connections"
      part={name}
      title={title}
      badge={
        <>
          {of}
          <Badge variant={state.connected ? "secondary" : "outline"}>{state.label}</Badge>
        </>
      }
      detail={state.detail}
    >
      {ids.map((id) => (
        <Setting key={id} id={id} />
      ))}
      {removable && !confirming && (
        <div>
          <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirming(true)}>
            Remove connection
          </Button>
        </div>
      )}
      {removable && confirming && (
        <div role="group" aria-label="Remove this connection?" className="flex flex-col gap-2 text-sm">
          <p>
            Remove {title}? Its settings and its mapping go back to how they were at the start, and what was read from it stays until the next full sync. Its tokens stay saved: take those away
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
    </SettingsPart>
  );
}

export function ConnectionSettings() {
  const settings = useSettings();
  const view = settings.data;
  if (!view) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the connections.")} />;
    return <Skeleton className="h-72" aria-label="Loading the connections" />;
  }
  const values = valuesOf(view);
  const list = listOf(view);
  const changed = (id: string) => view.from[id] === "file";
  return (
    <div className="flex flex-col gap-6">
      {view.sampleData && <Note>This sluis runs on sample data, so nothing here is read from or sent to a real tool. Connections you set are kept, and used once it runs on your own.</Note>}
      {!view.sampleData && nothingConnected(values) && <Note>Nothing is connected yet. Connect Jira, Azure DevOps, GitHub or several of them, and the first read starts by itself.</Note>}
      {view.connections.map((connection) => (
        <Connection key={connection.name} connection={connection} values={values} list={list} changed={changed} />
      ))}
    </div>
  );
}
