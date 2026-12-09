/**
 * The connections on the settings page (PLAN.md milestone 24): Jira and Azure DevOps, each with
 * where it is, which projects to read, and its two tokens. This page is the only place they come
 * from: the worker reads with what's saved here from its next run on, and the app changes a tool
 * once it has a write token.
 *
 * A token goes to the api and never comes back: the page knows only whether one is saved. Saving
 * a connection changes nothing in Jira or Azure DevOps; it only starts a read.
 *
 * Each connected tool also says who I am in it ("This is me"): the read token's owner, as the
 * sync found them, or someone I pick from the people it has seen there.
 */
import { SOURCE_LABELS, type AdoConnectionInput, type JiraConnectionInput, type SettingsView, type Source } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { Field, FormActions, NO_TOKEN_CHANGE, TextField, TokenField, tokenInput, type TokenDraft } from "@/components/settings-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { queryKeys, useMeta, useSettings } from "@/lib/queries";

/** A tool's form as I'm filling it in. `fields` are its own: Jira's address and email, Azure DevOps's organization. */
interface Draft {
  fields: Record<string, string>;
  /** As typed: several separated by commas. */
  projects: string;
  readToken: TokenDraft;
  writeToken: TokenDraft;
  readTokenExpiresAt: string | null;
  writeTokenExpiresAt: string | null;
}

type Saved = NonNullable<SettingsView["jira"]> | NonNullable<SettingsView["azureDevOps"]>;

interface ToolForm {
  tool: Source;
  /** In a sentence about what the tool calls its token. */
  tokenWord: string;
  fields: { key: string; label: string; placeholder: string; hint: string; type?: "email" | "url" }[];
  projects: { placeholder: string; hint: string };
  readHint: string;
  writeHint: string;
}

const FORMS: Record<Source, ToolForm> = {
  jira: {
    tool: "jira",
    tokenWord: "API token",
    fields: [
      { key: "baseUrl", label: "Address", placeholder: "https://your-site.atlassian.net", hint: "Your site's address. With a scoped token it's https://api.atlassian.com/ex/jira/ and your cloud id.", type: "url" },
      { key: "email", label: "Account email", placeholder: "you@example.com", hint: "The Atlassian account the tokens belong to.", type: "email" },
    ],
    projects: { placeholder: "SHOP, PAY", hint: "By their keys. Separate several with commas." },
    readHint: "Reads issues, boards and sprints. The sync uses it and nothing else does.",
    writeHint: "Used only when you save, drag, create, delete or apply. Without it Jira is read-only here.",
  },
  "azure-devops": {
    tool: "azure-devops",
    tokenWord: "personal access token",
    fields: [{ key: "org", label: "Organization", placeholder: "your-organization", hint: "Its name: the part after dev.azure.com/ in its address." }],
    projects: { placeholder: "Phoenix, Atlas", hint: "By their names. Separate several with commas." },
    readHint: "A personal access token with Work Items (Read). The sync uses it and nothing else does.",
    writeHint: "A token with Work Items (Read & write), used only when you save, drag, create, delete or apply. Without it Azure DevOps is read-only here.",
  },
};

function draftOf(form: ToolForm, saved: Saved | null): Draft {
  const values = (saved ?? {}) as Record<string, unknown>;
  return {
    fields: Object.fromEntries(form.fields.map((field) => [field.key, typeof values[field.key] === "string" ? (values[field.key] as string) : ""])),
    projects: saved?.projects.join(", ") ?? "",
    readToken: NO_TOKEN_CHANGE,
    writeToken: NO_TOKEN_CHANGE,
    readTokenExpiresAt: saved?.readTokenExpiresAt ?? null,
    writeTokenExpiresAt: saved?.writeTokenExpiresAt ?? null,
  };
}

const projectsOf = (text: string) =>
  text
    .split(",")
    .map((project) => project.trim())
    .filter(Boolean);

/** What the api takes: the form's values, and each token only when it changes. */
function inputOf(draft: Draft): Record<string, unknown> {
  const read = tokenInput(draft.readToken);
  const write = tokenInput(draft.writeToken);
  return {
    ...draft.fields,
    projects: projectsOf(draft.projects),
    readTokenExpiresAt: draft.readTokenExpiresAt,
    writeTokenExpiresAt: draft.writeTokenExpiresAt,
    ...(read ? { readToken: read.value } : {}),
    ...(write ? { writeToken: write.value } : {}),
  };
}

const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

/** "Reads and changes", "Reads only", or what's still missing. */
function stateWords(saved: Saved | null): { label: string; detail: string; connected: boolean } {
  if (!saved) return { label: "Not connected", detail: "Nothing is read from it.", connected: false };
  const projects = `${saved.projects.length === 1 ? "Project" : "Projects"} ${saved.projects.join(", ")}`;
  if (!saved.readToken) return { label: "No read token", detail: `${projects}. Nothing can be read until it has a read token.`, connected: false };
  return saved.writeToken
    ? { label: "Connected", detail: `${projects}. Read by the sync, and changed when you save, drag, create, delete or apply.`, connected: true }
    : { label: "Read-only", detail: `${projects}. Read by the sync. Without a write token the app can't change its items.`, connected: true };
}

function ConnectionForm({ form, saved, view }: { form: ToolForm; saved: Saved | null; view: SettingsView }) {
  const client = useQueryClient();
  const name = SOURCE_LABELS[form.tool];
  const stored = draftOf(form, saved);
  const [draft, setDraft] = useState(stored);
  const [confirming, setConfirming] = useState(false);
  const changed = !same(draft, stored);
  const follow = (next: SettingsView) => {
    client.setQueryData(queryKeys.settings, next);
    // What the app can change, the banner's token dates and the jobs' first read all follow a connection.
    void client.invalidateQueries({ queryKey: queryKeys.meta });
    void client.invalidateQueries({ queryKey: queryKeys.jobs });
  };
  const save = useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      form.tool === "jira" ? api.saveJiraConnection(input as unknown as JiraConnectionInput) : api.saveAdoConnection(input as unknown as AdoConnectionInput),
    onSuccess: (next) => {
      follow(next);
      setDraft(draftOf(form, form.tool === "jira" ? next.jira : next.azureDevOps));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.removeConnection(form.tool),
    onSuccess: (next) => {
      follow(next);
      setConfirming(false);
      setDraft(draftOf(form, null));
    },
  });
  // Saved in another tab: the form follows, unless I'm changing it.
  const [seen, setSeen] = useState(stored);
  if (!same(seen, stored)) {
    setSeen(stored);
    if (same(draft, seen)) setDraft(stored);
  }

  const refused = save.error instanceof ApiError ? save.error.fields : {};
  const set = (change: Partial<Draft>) => {
    save.reset();
    setDraft({ ...draft, ...change });
  };
  const state = stateWords(saved);
  const noKey = (key: "tokens" | "writeTokens") => (view.canSave[key] ? undefined : "Can't be saved here: sluis has no key to seal it with. Start sluis again.");

  return (
    <section aria-label={name} className="flex flex-col gap-4 rounded-lg border p-4">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{name}</h3>
          <Badge variant={state.connected ? "secondary" : "outline"}>{state.label}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{state.detail}</p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        {form.fields.map((field) => (
          <TextField
            key={field.key}
            label={field.label}
            hint={field.hint}
            placeholder={field.placeholder}
            value={draft.fields[field.key] ?? ""}
            invalid={refused[field.key]}
            {...(field.type ? { type: field.type } : {})}
            onChange={(value) => set({ fields: { ...draft.fields, [field.key]: value } })}
          />
        ))}
        <TextField label="Projects" hint={form.projects.hint} placeholder={form.projects.placeholder} value={draft.projects} invalid={refused.projects} onChange={(projects) => set({ projects })} />
      </div>

      <TokenField
        label="Read token"
        hint={form.readHint}
        saved={saved?.readToken ?? false}
        draft={draft.readToken}
        locked={noKey("tokens")}
        expiresAt={draft.readTokenExpiresAt}
        onChange={(readToken) => set({ readToken })}
        onExpiresAt={(readTokenExpiresAt) => set({ readTokenExpiresAt })}
      />
      <TokenField
        label="Write token"
        hint={form.writeHint}
        saved={saved?.writeToken ?? false}
        draft={draft.writeToken}
        locked={noKey("writeTokens")}
        expiresAt={draft.writeTokenExpiresAt}
        onChange={(writeToken) => set({ writeToken })}
        onExpiresAt={(writeTokenExpiresAt) => set({ writeTokenExpiresAt })}
      />

      {saved && <MeField tool={form.tool} me={form.tool === "jira" ? view.me.jira : view.me.azureDevOps} />}

      <FormActions
        changed={changed}
        saving={save.isPending}
        saved={save.isSuccess}
        problem={save.isError ? errorMessage(save.error) : remove.isError ? errorMessage(remove.error) : null}
        saveLabel={saved ? "Save" : `Connect ${name}`}
        onCancel={() => {
          save.reset();
          setDraft(stored);
        }}
        onSave={() => save.mutate(inputOf(draft))}
      >
        {saved && !confirming && (
          <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirming(true)}>
            Remove connection
          </Button>
        )}
        {saved && confirming && (
          <Confirm
            question={`Remove ${name} and its tokens? What was read from it stays until the next full sync.`}
            busy={remove.isPending}
            onYes={() => remove.mutate()}
            onNo={() => setConfirming(false)}
          />
        )}
      </FormActions>
    </section>
  );
}

/** In the dropdown, "whoever the read token belongs to" rather than a person. */
const TOKEN_OWNER = "token-owner";

/**
 * Who I am in this tool, for Mine, the agent's "me" and what I'm notified about. The sync asks
 * the tool whose read token it is, so usually there's nothing to do; the list is for a token
 * that isn't my own, and holds the people the sync has seen in this tool, so it fills once the
 * connection has been read. A choice is saved as it's made: it changes nothing in the tool.
 */
function MeField({ tool, me }: { tool: Source; me: SettingsView["me"]["jira"] }) {
  const client = useQueryClient();
  const everyone = useMeta().data?.people ?? [];
  const people = everyone.filter((person) => person.tools.includes(tool)).sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = (id: string | null) => (id ? (everyone.find((person) => person.id === id)?.name ?? id) : null);
  const owner = nameOf(me.detected);
  const save = useMutation({
    mutationFn: (personId: string | null) => api.saveMe({ tool, personId }),
    onSuccess: (next) => {
      client.setQueryData(queryKeys.settings, next);
      // Mine and the agent's "me" read who I am from the same place.
      void client.invalidateQueries({ queryKey: queryKeys.meta });
    },
  });
  const nothingYet = people.length === 0 && !owner;
  const hint = save.isError ? (
    <span className="text-destructive">{errorMessage(save.error)}</span>
  ) : nothingYet ? (
    "Fills in once this connection has been read: the first sync finds whose read token it is, and the people to pick from."
  ) : me.chosen ? (
    `You picked this yourself.${owner ? ` The read token belongs to ${owner}.` : ""} It decides what Mine shows, who "me" is for the agent, and what you're notified about.`
  ) : owner ? (
    `Found from the read token. It decides what Mine shows, who "me" is for the agent, and what you're notified about. Pick someone else if the token isn't your own.`
  ) : (
    `${SOURCE_LABELS[tool]} didn't say whose read token this is. Pick yourself, so Mine, the agent's "me" and your notifications know who you are.`
  );
  return (
    <Field label="This is me" hint={hint}>
      {({ id, hintId }) => (
        <Select
          value={me.chosen ?? TOKEN_OWNER}
          disabled={nothingYet || save.isPending}
          onValueChange={(value) => save.mutate(value === TOKEN_OWNER ? null : value)}
        >
          <SelectTrigger id={id} aria-describedby={hintId} className="w-full sm:w-1/2">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TOKEN_OWNER}>{owner ? `${owner} (the read token's owner)` : "The read token's owner (not found yet)"}</SelectItem>
            {people.length > 0 && <SelectSeparator />}
            {people.map((person) => (
              <SelectItem key={person.id} value={person.id}>
                {person.name}
              </SelectItem>
            ))}
            {/* Whom I picked, when the sync no longer lists them in this tool: still shown, so the choice can be seen and changed. */}
            {me.chosen && !people.some((person) => person.id === me.chosen) && <SelectItem value={me.chosen}>{nameOf(me.chosen)}</SelectItem>}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

function Confirm({ question, busy, onYes, onNo }: { question: string; busy: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <div role="group" aria-label="Remove this connection?" className="flex flex-wrap items-center gap-2 text-sm">
      <span>{question}</span>
      <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={onYes}>
        {busy ? "Removing…" : "Remove"}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onNo}>
        Keep
      </Button>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border bg-muted/50 p-3 text-sm">{children}</p>;
}

export function ConnectionSettings() {
  const settings = useSettings();
  const view = settings.data;
  if (!view) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the connections.")} />;
    return <Skeleton className="h-72" aria-label="Loading the connections" />;
  }
  return (
    <div className="flex flex-col gap-4">
      {view.sampleData && <Note>This sluis runs on sample data, so nothing here is read from or sent to a real tool. Connections you save are kept, and used once it runs on your own.</Note>}
      {!view.sampleData && !view.jira && !view.azureDevOps && <Note>Nothing is connected yet. Connect Jira, Azure DevOps or both, and the first read starts by itself.</Note>}
      <ConnectionForm form={FORMS["azure-devops"]} saved={view.azureDevOps} view={view} />
      <ConnectionForm form={FORMS.jira} saved={view.jira} view={view} />
    </div>
  );
}
