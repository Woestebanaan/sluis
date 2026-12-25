/**
 * The connections on the settings page (PLAN.md milestones 24 and 28; GitHub: M34): Jira, Azure
 * DevOps and GitHub, each with where it is, which projects to read, which secrets hold its
 * tokens, and who I am in it. GitHub is github.com, so it has Projects and no address. Every one is a setting, a row that saves by itself (setting-row.tsx); a tool is
 * connected once its address (or organization), the account's email for Jira, and a project
 * are set, and it's read once the secret its read token names is saved.
 *
 * No token is here: a row names a secret, and the token itself goes in under Secrets, never to
 * be shown again. Setting a connection changes nothing in Jira, Azure DevOps or GitHub; it only starts
 * a read. "Remove connection" takes the tool's lines out of settings.jsonc, after asking: the
 * connection's and its part of the mapping, since field ids chosen for one site are wrong for
 * another. Its secrets stay saved.
 */
import { connectedTools, connectionNeeds, hasTokenSetting, listWords, SOURCE_LABELS, SOURCE_SLOT, tokenSecretOf, unfinishedConnections, type SecretView, type SettingsValues, type Source } from "@planner/core";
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
import { connectionSettings, mappingSettings, valuesOf } from "@/lib/setting-rows";
import { nothingConnected, TOOLS_IN_SETTINGS } from "@/lib/tools-in-settings";

/** A tool as its settings' ids start. */
const PREFIX = SOURCE_SLOT;

/** What I do in the app that changes a tool's items. An issue isn't deleted from here in GitHub (PLAN.md M34, choice 5). */
const CHANGED_BY: Record<Source, string> = {
  jira: "save, drag, create, delete or apply",
  "azure-devops": "save, drag, create, delete or apply",
  github: "save, drag, create or apply",
};

/** "Connected", "Read-only", or what's still missing, also when only a token was given. The secrets are left out of it until they're read. */
function stateWords(tool: Source, values: SettingsValues, secrets: SecretView[] | undefined): { label: string; detail: string; connected: boolean } {
  const name = SOURCE_LABELS[tool];
  const connection = connectedTools(values)[PREFIX[tool]];
  if (!connection) {
    // Begun and not finished: what it still needs, in the words the rest of sluis says it with.
    const unfinished = unfinishedConnections(values).find((sentence) => sentence.startsWith(name));
    if (unfinished) return { label: "Not connected", detail: unfinished, connected: false };
    // Not begun, yet a token is saved for it (given first, or left by a connection that was removed): a token alone connects nothing, so say what does.
    const tokenSaved = secrets?.some((secret) => secret.saved && (["read", "write"] as const).some((token) => tokenSecretOf(values, tool, token)?.name === secret.name)) ?? false;
    const needs = connectionNeeds(values)[PREFIX[tool]];
    return {
      label: "Not connected",
      detail: tokenSaved ? `Nothing is read from it. A token is saved, but it still needs ${listWords(needs)}: fill ${needs.length === 1 ? "it" : "them"} in here.` : "Nothing is read from it.",
      connected: false,
    };
  }
  const projects = `${connection.projects.length === 1 ? "Project" : "Projects"} ${connection.projects.join(", ")}`;
  if (!secrets) return { label: "Connected", detail: `${projects}.`, connected: true };
  const saved = (token: "read" | "write") => {
    const named = tokenSecretOf(values, tool, token);
    return secrets.some((secret) => secret.saved && secret.name === named?.name && secret.use === token);
  };
  if (!saved("read")) return { label: "No read token", detail: `${projects}. Nothing can be read until the secret its read token names is saved.`, connected: false };
  // A tool whose items sluis can't change yet has no write token to save.
  if (!hasTokenSetting(tool, "write")) return { label: "Read-only", detail: `${projects}. Read by the sync. Changing ${name}'s items from the app isn't built yet.`, connected: true };
  return saved("write")
    ? { label: "Connected", detail: `${projects}. Read by the sync, and changed when you ${CHANGED_BY[tool]}.`, connected: true }
    : { label: "Read-only", detail: `${projects}. Read by the sync. Without a write token the app can't change its items.`, connected: true };
}

function Tool({ tool, values, changed }: { tool: Source; values: SettingsValues; changed: (id: string) => boolean }) {
  const name = SOURCE_LABELS[tool];
  const ids = connectionSettings(PREFIX[tool]);
  const state = stateWords(tool, values, useSecrets().data?.secrets);
  const [confirming, setConfirming] = useState(false);
  const remove = useChangeSettings();
  // What goes with the connection: its own settings, and its part of the mapping.
  const all = [...ids, ...mappingSettings(PREFIX[tool])];
  // Something to take out: a line of the file that's this tool's.
  const removable = all.some(changed);

  return (
    <SettingsPart section="connections" part={PREFIX[tool]} badge={<Badge variant={state.connected ? "secondary" : "outline"}>{state.label}</Badge>} detail={state.detail}>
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
            Remove {name}? Its settings and its mapping go back to how they were at the start, and what was read from it stays until the next full sync. Its tokens stay saved: take those away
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
  const changed = (id: string) => view.from[id] === "file";
  return (
    <div className="flex flex-col gap-6">
      {view.sampleData && <Note>This sluis runs on sample data, so nothing here is read from or sent to a real tool. Connections you set are kept, and used once it runs on your own.</Note>}
      {!view.sampleData && nothingConnected(values) && <Note>Nothing is connected yet. Connect Jira, Azure DevOps, GitHub or several of them, and the first read starts by itself.</Note>}
      {TOOLS_IN_SETTINGS.map((tool) => (
        <Tool key={tool} tool={tool} values={values} changed={changed} />
      ))}
    </div>
  );
}
