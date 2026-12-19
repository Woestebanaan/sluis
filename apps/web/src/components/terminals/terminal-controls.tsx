/**
 * The controls of Settings › Terminals' four settings that are more than a switch (PLAN.md M31;
 * the section itself is terminal-settings.tsx): kubectl's file, the clusters, the kinds of
 * terminal, and how long an ended one stays.
 *
 * A cluster isn't set up here. sluis uses kubectl's own sign-in: the contexts of its files are
 * listed, and one is switched on. Nothing of a sign-in is kept or shown. Which files is the one
 * thing set: ~/.kube/config unless changed, written as the variable KUBECONFIG is, so several
 * go in with a colon between them; then a context's line says which file it's from. My click
 * on a context's switch has sluis look at its cluster: one whose namespace wasn't made ready
 * isn't switched on, and its line opens to the kubectl that makes it ready, to copy and run: the
 * namespace's YAML inside the first command, with that context's own names in them, written for
 * PowerShell on Windows. While it's open, kubectl's files are read again until they have the
 * context the second command adds, which is then listed to switch on. In the Mac's app, one on
 * the local network that doesn't answer links to System Settings' Local Network (2026-12-18).
 * Once one is switched on, a test container there says whether it holds a terminal to its
 * network, and its line says what it found, with Test again. Where none I switched on does,
 * a kind can't choose a list (2026-12-18).
 *
 * A kind's network is what New terminal starts with, and a start can choose another
 * (2026-12-18). A kind of terminal names a secret as it's saved under Secrets and as its program looks for
 * it. A value is never typed, shown or sent here. A kind has no MCP servers: they're ticked at
 * each start, in New terminal alone (2026-12-14). Its config files, its program's own settings
 * such as Claude Code's ~/.claude/settings.json, are text set here alone, and New terminal shows
 * them as they are (2026-12-18). Any of its texts can name a variable: it shows as it's written,
 * and the opened kind says what each is now (PLAN.md M38).
 */
import {
  type ClusterLimits,
  type ClusterLook,
  type ClusterRow,
  CONFIG_FILE_TEMPLATES,
  configFilesOverwritten,
  DEFAULT_MEMORY_GB,
  EMPTY_TERMINAL_PROFILE,
  type EnabledContext,
  freeProfileName,
  holdsKey,
  kindOfTemplate,
  kubeconfigFiles,
  kubeconfigText,
  limitScale,
  limitScaleWords,
  makeReadyCommands,
  mayBeOnLocalNetwork,
  NAMESPACE_MEMORY_GB,
  networkChoosable,
  networkDescription,
  networkNotHeldWords,
  networkEntriesOf,
  NOTHING_LISTED_WARNING,
  reachesNothing,
  sameValue,
  signInSentence,
  TERMINAL_NETWORK_WORDS,
  TERMINAL_NETWORKS,
  TERMINAL_PROFILE_TEMPLATES,
  secretNameOf,
  secretsInFiles,
  type TerminalConfigFile,
  type TerminalNetworkKind,
  type TerminalProfile,
  variableReference,
  variablesNamedIn,
  withContext,
} from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { ChevronDown, KeyRound, Loader2, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Code } from "@/components/code";
import { draftKeys, SecretsLink, useDraftText, type SettingControlProps } from "@/components/setting-row";
import { LimitSlider } from "@/components/terminals/limit-slider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { dayDate, errorMessage } from "@/lib/format";
import { isWindows } from "@/lib/keys";
import { useSavedKey } from "@/lib/model-server";
import { queryKeys, useSecrets, useSetting, useTerminalClusters, useVariables } from "@/lib/queries";
import { shellInvoke } from "@/lib/shell";
import { titleBar } from "@/lib/title-bar";

const linkClass = "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

// ---------------------------------------------------------------------------
// kubectl's file
// ---------------------------------------------------------------------------

/** kubectl's files as the variable KUBECONFIG writes them. Under it, a file that isn't there or can't be read. */
export function KubeconfigControl({ value, changed, controlId, describedBy, invalid, save, reset, touched }: SettingControlProps) {
  const clusters = useTerminalClusters().data;
  const separator = clusters?.separator ?? ":";
  const files = value as string[];
  const stored = kubeconfigText(files, separator);
  const draft = useDraftText(stored);

  const commit = () => {
    if (!draft.dirty) return;
    const next = kubeconfigFiles(draft.text, separator);
    const after = { onSuccess: () => draft.settle(kubeconfigText(next, separator)) };
    if (next.length === 0) {
      if (changed) reset({ onSuccess: () => draft.settle("") });
      else draft.settle(stored);
    } else if (sameValue(next, files)) draft.settle(stored);
    else save(next, after);
  };
  const problems = (clusters?.files ?? []).filter((file) => file.problem);

  return (
    <div className="flex flex-col gap-1">
      <Input
        id={controlId}
        value={draft.text}
        placeholder={`~/.kube/config${separator}~/.kube/another.yaml`}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        autoComplete="off"
        spellCheck={false}
        className="font-mono md:text-sm"
        onChange={(event) => {
          if (!draft.dirty) touched();
          draft.type(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={draftKeys(commit, () => (draft.settle(stored), touched()))}
      />
      {problems.map((file) => (
        <p key={file.path} className="text-xs text-destructive">
          <span className="font-mono wrap-anywhere">{file.path}</span>: {file.problem}
        </p>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Clusters
// ---------------------------------------------------------------------------

/**
 * How a context's namespace is made ready: kubectl with its own names in it, the namespace's YAML
 * inside the first command, to copy and run. What it makes is behind More.
 */
function MakeReady({ row, namespace, yaml }: { row: ClusterRow; namespace: string; yaml: string }) {
  const [more, setMore] = useState(false);
  const shell = isWindows() ? "powershell" : "posix";
  const { context, commands } = makeReadyCommands(row, yaml, shell);
  const itself = context === row.name;
  const listed = useTerminalClusters({ waitingFor: context }).data?.contexts.some((one) => one.name === context) ?? false;
  return (
    <div className="flex flex-col gap-2 border-t px-3 py-2.5">
      <p className="text-xs text-muted-foreground">
        {itself ? (
          <>Run this on this computer, then switch this one on again.</>
        ) : listed ? (
          <>
            <span className="font-mono">{context}</span> is listed now: switch that one on.
          </>
        ) : (
          <>
            Run these on this computer. Then <span className="font-mono">{context}</span> shows in this list: switch that one on.
          </>
        )}{" "}
        <button type="button" className={linkClass} aria-expanded={more} aria-label={`${more ? "Less" : "More"} about making ${row.name} ready`} onClick={() => setMore(!more)}>
          {more ? "Less" : "More"}
        </button>
      </p>
      {more && (
        <p className="text-xs text-muted-foreground">
          The first command makes the namespace <span className="font-mono">{namespace}</span> on that cluster: a limit on what its terminals may use together ({NAMESPACE_MEMORY_GB} GB of memory, which you can change in it), root that stays inside a container, and no network
          but what a pod lists.{itself ? "" : " The second adds a context to kubectl's file that points at it, with the sign-in you have."} sluis runs none of it: you do, once.
        </p>
      )}
      <Code code={commands.join("\n")} language={shell === "powershell" ? "powershell" : "bash"} label={`The kubectl that makes ${row.name} ready`} className="max-h-72" />
    </div>
  );
}

/**
 * In the Mac's app, under a cluster on the local network that doesn't answer: macOS keeps an app
 * off the local network until it's switched on under Local Network, and then the cluster just
 * doesn't answer. The link opens that setting (the shell's `open_local_network_settings`).
 */
function LocalNetworkHint({ server }: { server: string }) {
  if (titleBar() !== "mac" || !mayBeOnLocalNetwork(server)) return null;
  return (
    <p className="text-xs text-muted-foreground">
      macOS may keep sluis off the local network.{" "}
      <button type="button" className={linkClass} onClick={() => void shellInvoke(window)?.("open_local_network_settings")}>
        Open Local Network settings
      </button>
    </p>
  );
}

/** Whether an enabled cluster holds a terminal to its network, as its last test or terminal found, with Test again. */
function NetworkLine({ row, testing, error, onTest }: { row: ClusterRow; testing: boolean; error?: string; onTest: () => void }) {
  if (testing) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
        <Loader2 aria-hidden className="size-3 animate-spin" />
        Testing whether it holds a terminal to its network…
      </p>
    );
  }
  const network = row.network;
  const said = error ?? network?.said;
  const again = (
    <button type="button" className={linkClass} aria-label={`Test the network of ${row.name}${network ? " again" : ""}`} onClick={onTest}>
      {network ? "Test again" : "Test it"}
    </button>
  );
  const amber = "text-xs text-amber-700 dark:text-amber-400";
  return (
    <>
      {network?.held === false && <p className={amber}>{networkNotHeldWords(row.name)}{said ? null : <> {again}</>}</p>}
      {network?.held === true && <p className="text-xs text-muted-foreground">It holds a terminal to its network.{said ? null : <> {again}</>}</p>}
      {network?.held === undefined && !said && <p className="text-xs text-muted-foreground">Whether it holds a terminal to its network isn&apos;t tested yet. {again}</p>}
      {said && <p className={amber}>Couldn&apos;t test its network: {said} {again}</p>}
    </>
  );
}

const STATE_BADGE: Record<NonNullable<ClusterRow["state"]>, { label: string; amber: boolean }> = {
  ready: { label: "Answers", amber: false },
  notReady: { label: "Not made ready", amber: true },
  refused: { label: "Refused", amber: true },
  silent: { label: "Doesn't answer", amber: true },
};

/** A context of kubectl's files: switched on, terminals may run there. One whose namespace isn't ready opens to how it's made so. */
function Context({
  row,
  several,
  namespace,
  yaml,
  busy,
  onSwitch,
  testing,
  testError,
  onTest,
}: {
  row: ClusterRow;
  several: boolean;
  namespace: string;
  yaml: string;
  busy: boolean;
  onSwitch: (on: boolean, done: (look: ClusterLook | Error | undefined) => void) => void;
  testing: boolean;
  testError?: string;
  onTest: () => void;
}) {
  // What my last click on its switch found, when that kept it off.
  const [looked, setLooked] = useState<ClusterLook | Error>();
  const [looking, setLooking] = useState(false);
  const [how, setHow] = useState(false);
  const used = row.enabled && !row.moved;
  const state = used ? row.state : looked instanceof Error ? undefined : looked?.state;
  const said = used ? row.said : looked instanceof Error ? looked.message : looked?.said;
  const notReady = state === "notReady";
  const badge = state ? STATE_BADGE[state] : undefined;
  const gone = row.enabled && row.cant !== undefined && row.cluster === "";

  return (
    <li className="rounded-lg border" data-context={row.name}>
      <div className="flex items-start gap-3 px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{row.name}</span>
            {badge && (
              <Badge variant={badge.amber ? "outline" : "secondary"} className={cn(badge.amber && "border-amber-500/50 text-amber-700 dark:text-amber-400")}>
                {badge.label}
              </Badge>
            )}
            {row.moved && (
              <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
                Address changed
              </Badge>
            )}
          </div>
          {!gone && (
            <p className="truncate text-xs text-muted-foreground">
              <span className="font-mono">{row.server}</span>, namespace <span className="font-mono">{row.namespace}</span>
              {several && (
                <>
                  , from <span className="font-mono wrap-anywhere">{row.file}</span>
                </>
              )}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {!gone && signInSentence(row.signIn)}
            {row.tokenRunsOut && ` The token runs out ${dayDate(row.tokenRunsOut.slice(0, 10))}.`}
            {row.cant && ` ${row.cant}`}
            {row.moved && " It was switched on at another address, so it isn't used until you switch it on again."}
          </p>
          {said && !notReady && <p className="text-xs text-destructive">{said}</p>}
          {state === "silent" && <LocalNetworkHint server={row.server} />}
          {used && state === "ready" && <NetworkLine row={row} testing={testing} {...(testError ? { error: testError } : {})} onTest={onTest} />}
        </div>
        {notReady && (
          <Button type="button" size="xs" variant="ghost" className="mt-0.5 text-muted-foreground" aria-expanded={how} onClick={() => setHow(!how)}>
            Make it ready
            <ChevronDown aria-hidden className={cn("transition-transform", how && "rotate-180")} />
          </Button>
        )}
        {looking && <Loader2 aria-hidden className="mt-1.5 size-4 animate-spin text-muted-foreground" />}
        <Switch
          checked={used}
          // One that can't be used can still be switched off.
          disabled={busy || looking || (!row.enabled && row.cant !== undefined)}
          aria-label={`Terminals on ${row.name}`}
          className="mt-1"
          onCheckedChange={(on) => {
            setLooked(undefined);
            setLooking(on);
            onSwitch(on, (found) => {
              setLooking(false);
              setLooked(found);
              if (found && !(found instanceof Error) && found.state === "notReady") setHow(true);
            });
          }}
        />
      </div>
      {notReady && how && <MakeReady row={row} namespace={namespace} yaml={yaml} />}
    </li>
  );
}

/**
 * The contexts of kubectl's files, each with a switch. Switching one on first looks at its
 * cluster, and saves it by its name and its address only when its namespace is made ready.
 */
export function ContextsControl({ value, pending, save }: SettingControlProps) {
  const clusters = useTerminalClusters();
  const look = useMutation({ mutationFn: api.lookAtCluster });
  const queryClient = useQueryClient();
  // On my click alone: right after a switch-on, and on Test again. It can take a minute, for its image.
  const test = useMutation({ mutationFn: api.testClusterNetwork, onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.terminalClusters }) });
  const enabled = value as EnabledContext[];
  const view = clusters.data;

  if (clusters.isError) return <p className="text-xs text-destructive">{errorMessage(clusters.error)}</p>;
  if (!view) return <p className="text-xs text-muted-foreground">Reading kubectl&apos;s file…</p>;

  const flip = (row: ClusterRow, to: boolean, done: (look: ClusterLook | Error | undefined) => void) => {
    const context = { name: row.name, server: row.server };
    if (!to) {
      save(withContext(enabled, context, false), { onSuccess: () => done(undefined), onError: () => done(undefined) });
      return;
    }
    look.mutate(context, {
      onSuccess: (found) => {
        if (found.state === "ready") save(withContext(enabled, context, true), { onSuccess: () => (done(undefined), test.mutate(context)), onError: () => done(undefined) });
        else done(found);
      },
      onError: (error) => done(new Error(errorMessage(error))),
    });
  };

  return (
    <div className="flex flex-col gap-2">
      {view.contexts.length === 0 ? (
        <p className="text-xs text-muted-foreground">kubectl&apos;s file has no context. Sign in to a cluster with kubectl, and it shows here.</p>
      ) : (
        <ul aria-label="Clusters" className="flex flex-col gap-2">
          {view.contexts.map((row) => (
            <Context
              key={row.name}
              row={row}
              several={view.files.length > 1}
              namespace={view.namespace}
              yaml={view.namespaceYaml}
              busy={pending !== undefined}
              onSwitch={(to, done) => flip(row, to, done)}
              testing={test.isPending && test.variables.name === row.name}
              {...(test.isError && test.variables.name === row.name ? { testError: errorMessage(test.error) } : {})}
              onTest={() => test.mutate({ name: row.name, server: row.server })}
            />
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">For one that isn&apos;t listed, sign in to it with kubectl.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pods: a kind of terminal each, and called a kind in the code
// ---------------------------------------------------------------------------

/** A line of a kind: its name, one short sentence, and its field. */
function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid gap-x-4 gap-y-1 sm:grid-cols-[9.5rem_1fr]">
      <span className="pt-1.5 text-sm font-medium">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">
        {children}
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

/** A text of a kind: saved when I leave the field or press Enter, put back by Escape. */
function KindText({ label, value, onSave, mono = false, lines = false, placeholder }: { label: string; value: string; onSave: (text: string) => void; mono?: boolean; lines?: boolean; placeholder?: string }) {
  const draft = useDraftText(value);
  const commit = () => {
    if (draft.dirty && draft.text !== value) onSave(draft.text);
    else draft.settle(value);
  };
  const shared = {
    "aria-label": label,
    value: draft.text,
    placeholder,
    autoComplete: "off",
    spellCheck: false,
    onBlur: commit,
  };
  return lines ? (
    <Textarea {...shared} rows={Math.min(8, Math.max(2, draft.text.split("\n").length))} className={cn("min-h-0 md:text-sm", mono && "font-mono md:text-xs")} onChange={(event) => draft.type(event.target.value)} />
  ) : (
    <Input {...shared} className={cn("h-8 md:text-sm", mono && "font-mono md:text-xs")} onChange={(event) => draft.type(event.target.value)} onKeyDown={draftKeys(commit, () => draft.settle(value))} />
  );
}

/** A number of a kind that may be left empty, which is no limit: its longest run. */
function KindNumber({ label, value, unit, onSave }: { label: string; value: number | undefined; unit: string; onSave: (value: number | undefined) => void }) {
  const stored = value === undefined ? "" : String(value);
  const draft = useDraftText(stored);
  const commit = () => {
    const typed = draft.text.trim().replace(",", ".");
    if (typed === stored) draft.settle(stored);
    else if (typed === "") onSave(undefined);
    else if (Number.isFinite(Number(typed)) && Number(typed) > 0) onSave(Number(typed));
    else draft.settle(stored);
  };
  return (
    <div className="flex items-center gap-2">
      <Input aria-label={label} inputMode="decimal" value={draft.text} placeholder="No limit" autoComplete="off" className="h-8 w-28 md:text-sm" onChange={(event) => draft.type(event.target.value)} onBlur={commit} onKeyDown={draftKeys(commit, () => draft.settle(stored))} />
      <span className="text-xs text-muted-foreground">{unit}</span>
    </div>
  );
}

/** What a name in a kind's environment can be, in the choice's order, each with what its field asks for. */
const ENVIRONMENT_WAYS = {
  text: { label: "Text", asks: "its text", of: "text" },
  variable: { label: "Variable", asks: "its name under Variables", of: "variable" },
  secret: { label: "Secret", asks: "its name under Secrets", of: "secret" },
} as const;
type EnvironmentWay = keyof typeof ENVIRONMENT_WAYS;

/**
 * What I put in a kind's environment, each under the name its program looks for (2026-12-19:
 * "change Secrets into Environment settings … so you can set variable and secrets"): a text, which
 * may name variables of sluis's and is changed in place, or a secret by the name it's saved under.
 * Added is in. The choice starts at Secret, so a key pasted without a look isn't kept as text.
 */
function KindEnvironment({ kind, onSave }: { kind: TerminalProfile; onSave: (change: (latest: TerminalProfile) => TerminalProfile) => void }) {
  const saved = useSecrets().data?.secrets ?? [];
  const variables = useVariables().data?.variables;
  const [as, setAs] = useState("");
  const [way, setWay] = useState<EnvironmentWay>("secret");
  const [typed, setTyped] = useState("");
  const texts = Object.entries(kind.env ?? {});
  const name = as.trim();
  const taken = kind.secrets.some((one) => one.as === name) || Object.hasOwn(kind.env ?? {}, name);
  /** Without the key at all once the last is taken out, as a kind that never had one. */
  const setTexts = (change: (env: Record<string, string>) => Record<string, string>) =>
    onSave((latest) => {
      const { env: before, ...rest } = latest;
      const env = change(before ?? {});
      return Object.keys(env).length > 0 ? { ...rest, env } : rest;
    });
  const ready = name !== "" && !taken && (way === "text" || typed.trim() !== "");
  const add = () => {
    if (!ready) return;
    // A secret written as a config file names one is that secret.
    const secret = way === "secret" ? typed.trim() : /^\$\{secret:([^{}]+)\}$/.exec(typed.trim())?.[1];
    if (secret !== undefined) onSave((latest) => ({ ...latest, secrets: [...latest.secrets, { as: name, secret }] }));
    else setTexts((env) => ({ ...env, [name]: way === "variable" ? variableReference(typed.trim()) : typed }));
    setAs("");
    setTyped("");
  };
  const amber = "text-xs text-amber-700 dark:text-amber-400";
  const aboutSecret = (secret: string) => {
    const known = saved.find((entry) => entry.name === secret && entry.saved);
    if (!known)
      return (
        <p className={amber}>
          No secret is saved as {secret} yet. Save it under <SecretsLink secret={secret}>Secrets</SecretsLink>.
        </p>
      );
    return known.use === "write" && <p className={amber}>Saved for changing: a program in the terminal can do with it whatever it allows, without asking you.</p>;
  };
  const aboutText = (text: string) => {
    const missing = variables ? variablesNamedIn(text).filter((one) => !variables.some((variable) => variable.name === one && variable.value !== null)) : [];
    return missing.length > 0 && <p className={amber}>{missing.join(" and ")} has no value under Variables, so no terminal starts from this pod.</p>;
  };
  const takeOut = (label: string, out: () => void) => (
    <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Take ${label} out of ${kind.name}`} onClick={out}>
      <X />
    </Button>
  );
  const row = "grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] items-center gap-2";
  const suggested = way === "secret" ? saved.map((entry) => entry.name) : way === "variable" ? (variables ?? []).filter((variable) => variable.value !== null).map((variable) => variable.name) : [];
  return (
    <>
      {texts.map(([one, text]) => (
        <div key={one} className="flex flex-col gap-0.5">
          <div className={row}>
            <span className="font-mono text-xs wrap-anywhere">{one}</span>
            <KindText label={`${kind.name}: ${one}`} value={text} mono onSave={(next) => setTexts((env) => ({ ...env, [one]: next }))} />
            {takeOut(one, () => setTexts((env) => Object.fromEntries(Object.entries(env).filter(([other]) => other !== one))))}
          </div>
          {aboutText(text)}
        </div>
      ))}
      {kind.secrets.map((one) => (
        <div key={one.as} className="flex flex-col gap-0.5">
          <div className={row}>
            <span className="font-mono text-xs wrap-anywhere">{one.as}</span>
            <span className="flex h-8 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <KeyRound aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">from {one.secret}</span>
            </span>
            {takeOut(one.as, () => onSave((latest) => ({ ...latest, secrets: latest.secrets.filter((other) => other.as !== one.as) })))}
          </div>
          {aboutSecret(one.secret)}
        </div>
      ))}
      {/* Named in a config file: it goes in there, and is taken out there. */}
      {secretsInFiles(kind.files).map(({ secret, paths }) => (
        <div key={`file ${secret}`} className="flex flex-col gap-0.5">
          <div className="flex h-8 items-center gap-1.5 text-xs text-muted-foreground">
            <KeyRound aria-hidden className="size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">
              {secret} in {paths.join(" and ")}
            </span>
          </div>
          {aboutSecret(secret)}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Input aria-label={`A name in ${kind.name}'s environment`} value={as} placeholder="NAME_IN_THE_CONTAINER" autoComplete="off" spellCheck={false} className="h-8 w-56 font-mono md:text-xs" onChange={(event) => setAs(event.target.value)} onKeyDown={(event) => event.key === "Enter" && add()} />
        <Select
          value={way}
          onValueChange={(chosen) => {
            setWay(chosen as EnvironmentWay);
            setTyped("");
          }}
        >
          <SelectTrigger size="sm" aria-label={`What to add to ${kind.name}'s environment`} className="w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(ENVIRONMENT_WAYS).map(([id, { label }]) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label={`The ${ENVIRONMENT_WAYS[way].of} to add to ${kind.name}`}
          {...(suggested.length > 0 ? { list: `environment-for-${kind.name}` } : {})}
          value={typed}
          placeholder={ENVIRONMENT_WAYS[way].asks}
          autoComplete="off"
          spellCheck={false}
          className="h-8 w-56 md:text-sm"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && add()}
        />
        <datalist id={`environment-for-${kind.name}`}>
          {suggested.map((one) => (
            <option key={one} value={one} />
          ))}
        </datalist>
        <Button type="button" variant="outline" size="xs" disabled={!ready} onClick={add}>
          Add
        </Button>
      </div>
      {taken && <p className={amber}>{name} is in it already. Take that one out first.</p>}
      {way === "text" && holdsKey(name) && <p className="text-xs text-muted-foreground">A text is kept as it is in settings.jsonc. For a real key, choose Secret.</p>}
    </>
  );
}

/** A config file's text: saved when I leave it, put back by Escape. As many lines as it has, up to a screenful. */
function ConfigText({ label, value, onSave }: { label: string; value: string; onSave: (text: string) => void }) {
  const draft = useDraftText(value);
  const commit = () => {
    if (draft.dirty && draft.text !== value) onSave(draft.text);
    else draft.settle(value);
  };
  return (
    <Textarea
      aria-label={label}
      value={draft.text}
      autoComplete="off"
      spellCheck={false}
      rows={Math.min(18, Math.max(3, draft.text.split("\n").length))}
      className="min-h-0 font-mono md:text-xs"
      onChange={(event) => draft.type(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Escape" && draft.settle(value)}
    />
  );
}

/** A path for a new config file that none of the kind's others has: `~/.config/file`, then `~/.config/file-2`. */
function freeConfigPath(wanted: string, files: readonly TerminalConfigFile[]): string {
  const taken = new Set(files.map((file) => file.path));
  if (!taken.has(wanted)) return wanted;
  for (let number = 2; ; number++) if (!taken.has(`${wanted}-${number}`)) return `${wanted}-${number}`;
}

/**
 * A kind's config files: each a path and its text, and Add a file, which starts from a harness's
 * own settings file or from nothing. A change is to the kind as it's last been saved.
 */
function KindFiles({ kind, onSave }: { kind: TerminalProfile; onSave: (change: (files: TerminalConfigFile[]) => TerminalConfigFile[]) => void }) {
  const files = kind.files ?? [];
  const at = (index: number, change: Partial<TerminalConfigFile>) => onSave((latest) => latest.map((one, where) => (where === index ? { ...one, ...change } : one)));
  return (
    <>
      {files.length === 0 && <p className="pt-1.5 text-xs text-muted-foreground">None.</p>}
      {files.map((file, index) => (
        // By its place and path: a file whose path changed is drawn again, with what's saved.
        <div key={`${index}:${file.path}`} data-config-file={file.path} className="flex flex-col gap-1.5 rounded-md border p-2">
          <div className="flex items-center gap-2">
            <KindText label={`${kind.name}: a config file's path`} value={file.path} mono onSave={(path) => at(index, { path: path.trim() })} />
            <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Take ${file.path} out of ${kind.name}`} onClick={() => onSave((latest) => latest.filter((_one, where) => where !== index))}>
              <X />
            </Button>
          </div>
          <ConfigText label={`${kind.name}: ${file.path}`} value={file.text} onSave={(text) => at(index, { text })} />
          {/\.json$/i.test(file.path) && <p className="text-xs text-muted-foreground">Checked as strict JSON when it&apos;s saved.</p>}
        </div>
      ))}
      <div className="pt-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="xs" variant="outline">
              <Plus />
              Add a file
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {CONFIG_FILE_TEMPLATES.map((template) => (
              <DropdownMenuItem key={template.label} disabled={files.some((file) => file.path === template.file.path)} onSelect={() => onSave((latest) => [...latest, template.file])}>
                {template.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => onSave((latest) => [...latest, { path: freeConfigPath("~/.config/file", latest), text: "" }])}>An empty one</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}

/** One kind of terminal. Closed, it's a line. */
/** A kind's change, made to the kind as it's last been saved or is being saved. */
type KindChange = (latest: TerminalProfile) => TerminalProfile;

/** Whether no cluster I switched on holds a terminal to its network, as far as is known: a list holds nowhere then. */
function useUnheld(): boolean {
  const used = (useTerminalClusters().data?.contexts ?? []).filter((row) => row.enabled && !row.moved);
  return used.length > 0 && used.every((row) => row.network?.held === false);
}

/**
 * A pod's Memory or Processors: its slider, which ends where the clusters I switched on do, and
 * under it what the cluster allows (2026-12-19). Until the clusters have answered, nothing is
 * said of them. What an empty one means stands in the field itself.
 */
function KindLimit({ title, label, value, unit = "", empty, hint, of, onSave }: { title: string; label: string; value: number | undefined; unit?: string; empty?: number; hint?: string; of: keyof ClusterLimits; onSave: (value: number | undefined) => void }) {
  const rows = useTerminalClusters().data?.contexts;
  const scale = limitScale(rows ?? [], of);
  const said = rows && limitScaleWords(scale, value, unit);
  return (
    <Field
      label={title}
      hint={
        (hint || said) && (
          <>
            {hint} {said && <span className={cn(said.over && "text-amber-700 dark:text-amber-400")}>{said.text}</span>}
          </>
        )
      }
    >
      <LimitSlider label={label} value={value} unit={unit} scale={scale} onSave={onSave} {...(empty === undefined ? {} : { empty })} />
    </Field>
  );
}

/** `kind` as it's written, with its variables by name (PLAN.md M38). */
function Kind({ kind, open: openAtFirst, onSave, onRemove }: { kind: TerminalProfile; open: boolean; onSave: (change: KindChange) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(openAtFirst);
  const [sure, setSure] = useState(false);
  const { network } = kind;
  // Nothing listed: it reaches nothing at all, and only that is said.
  const nothing = reachesNothing(kind);
  const unheld = useUnheld();
  // A list, where no cluster holds it: what it's for isn't so there, and only that is said.
  const cantHold = unheld && !networkChoosable(network, { held: false });
  const secretCount = kind.secrets.length + secretsInFiles(kind.files).length;
  const textCount = Object.keys(kind.env ?? {}).length;
  const secrets = secretCount === 0 ? "no secret" : secretCount === 1 ? "1 secret" : `${secretCount} secrets`;
  const set = (change: Partial<TerminalProfile>) => onSave((latest) => ({ ...latest, ...change }));
  /** Without the key at all once the last is taken out, as a kind that never had one. */
  const setFiles = (change: (files: TerminalConfigFile[]) => TerminalConfigFile[]) =>
    onSave((latest) => {
      const { files: before, ...rest } = latest;
      const next = change(before ?? []);
      return next.length > 0 ? { ...rest, files: next } : rest;
    });
  const overwritten = configFilesOverwritten(kind);
  /** Without the key at all when it's emptied: the file has no line that says nothing. */
  const without = (key: "memoryGb" | "processors" | "longestRunHours", value: number | undefined) =>
    onSave((latest) => {
      const { [key]: _gone, ...rest } = latest;
      return value === undefined ? rest : { ...rest, [key]: value };
    });
  return (
    <li className="rounded-lg border" data-kind={kind.name}>
      <button type="button" aria-expanded={open} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left outline-none hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => setOpen(!open)}>
        <span className="text-sm font-medium">{kind.name}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {kind.image}, {(kind.files?.length ?? 0) > 0 ? `${kind.files?.length === 1 ? "1 config file" : `${kind.files?.length} config files`}, ` : ""}
          {secrets}, {textCount > 0 ? `${textCount} ${textCount === 1 ? "text" : "texts"} in its environment, ` : ""}
          {nothing ? "no network" : TERMINAL_NETWORK_WORDS[network].label.toLowerCase()}
        </span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t px-3 py-3">
          <Field label="Name">
            <KindText label={`${kind.name}: name`} value={kind.name} onSave={(name) => set({ name })} />
          </Field>
          <Field label="Image" hint="What the container starts from. It needs sh and tar.">
            <KindText label={`${kind.name}: image`} value={kind.image} mono onSave={(image) => set({ image })} />
          </Field>
          <Field label="Setup" hint="Runs in the container before the command. One that fetches needs the internet.">
            <KindText label={`${kind.name}: setup`} value={kind.setup} mono lines onSave={(setup) => set({ setup })} />
            {overwritten.length > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Its setup or command writes over {overwritten.join(" and ")}, which sluis writes before the setup runs: the program finds what the setup leaves there, not the text under Config files.
              </p>
            )}
          </Field>
          <Field label="Command">
            <KindText label={`${kind.name}: command`} value={kind.command} mono onSave={(command) => set({ command })} />
          </Field>
          <Field
            label="Config files"
            hint="The program's own settings, such as Claude Code's or Qwen Code's settings.json, written in at each path before the setup; ~ is the container's home. It's kept as plain text in settings.jsonc, so name a secret here and never write one: ${secret:name} is filled in when a terminal starts, and so is ${variable:name}."
          >
            <KindFiles kind={kind} onSave={setFiles} />
          </Field>
          {/* Added is in: what's listed goes into every terminal of this kind, and nothing else of Secrets does. */}
          <Field label="Environment" hint="Every terminal of this pod gets these, and no other secret. A text may name variables, as ${variable:name}.">
            <KindEnvironment kind={kind} onSave={onSave} />
          </Field>
          <Field label="Network" hint={`${cantHold || nothing ? "" : `${networkDescription(network, unheld ? { held: false } : undefined, "no cluster you switched on keeps anything back")} `}New terminal starts with it, and can choose another for one start.`}>
            <Select
              value={network}
              onValueChange={(chosen) => {
                const next = chosen as TerminalNetworkKind;
                if (next !== network) set({ network: next });
              }}
            >
              <SelectTrigger size="sm" aria-label={`${kind.name}: network`} className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TERMINAL_NETWORKS.map((one) => (
                  <SelectItem key={one} value={one} disabled={unheld && !networkChoosable(one, { held: false })}>
                    {TERMINAL_NETWORK_WORDS[one].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {cantHold && <p className="text-xs text-amber-700 dark:text-amber-400">No cluster you switched on holds a terminal to its network, so this would let it reach anything. Choose the internet.</p>}
            {network === "addresses" && (
              <KindText
                label={`${kind.name}: addresses`}
                value={kind.addresses.join(", ")}
                mono
                placeholder="model.example.com:443, 192.0.2.0/24"
                onSave={(text) => set({ addresses: networkEntriesOf(text) })}
              />
            )}
            {nothing && !cantHold && <p className="text-xs text-amber-700 dark:text-amber-400">{NOTHING_LISTED_WARNING}</p>}
          </Field>
          <Field label="Longest run" hint="Then its program is ended. Its files stay.">
            <KindNumber label={`${kind.name}: longest run`} value={kind.longestRunHours} unit="hours" onSave={(value) => without("longestRunHours", value)} />
          </Field>
          <KindLimit
            title="Memory"
            label={`${kind.name}: memory`}
            value={kind.memoryGb}
            unit=" GB"
            empty={DEFAULT_MEMORY_GB}
            hint="A terminal that needs more is ended, and its files go with it."
            of="memoryGb"
            onSave={(value) => without("memoryGb", value)}
          />
          <KindLimit title="Processors" label={`${kind.name}: processors`} value={kind.processors} of="processors" onSave={(value) => without("processors", value)} />
          <div className="flex items-center gap-2">
            {sure ? (
              <>
                <Button type="button" size="xs" variant="destructive" onClick={onRemove}>
                  Remove {kind.name}
                </Button>
                <Button type="button" size="xs" variant="ghost" onClick={() => setSure(false)}>
                  Keep it
                </Button>
              </>
            ) : (
              <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setSure(true)}>
                Remove this pod…
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** The pods, each opening to its lines, and Add a pod, which starts from one of a few as text to change. */
export function ProfilesControl({ value, pending, save }: SettingControlProps) {
  const kinds = value as TerminalProfile[];
  const chatKeyName = secretNameOf(useSetting("ai.chat.key").value);
  const chatKey = useSavedKey("chat") ? chatKeyName : undefined;
  const unheld = useUnheld();
  // A change builds on what's on its way, while one is being saved: a second change made before the first is back doesn't put back what the first changed.
  const latest = (pending?.value ?? value) as TerminalProfile[];
  // The kind added last opens by itself.
  const [added, setAdded] = useState<string>();
  const add = (from: TerminalProfile) => {
    const name = freeProfileName(from.name, kinds.map((kind) => kind.name));
    save([...kinds, { ...from, name }], { onSuccess: () => setAdded(name) });
  };
  return (
    <div className="flex flex-col gap-2">
      {kinds.length === 0 ? (
        <p className="text-xs text-muted-foreground">None yet. Add one to start a terminal.</p>
      ) : (
        <ul aria-label="Pods" className="flex flex-col gap-2">
          {kinds.map((kind, index) => (
            // By its place and name: a kind that's renamed is drawn again, closed fields and all.
            <Kind
              key={`${index}:${kind.name}`}
              kind={kind}
              open={kind.name === added}
              onSave={(change) => {
                const base = latest[index]?.name === kind.name ? latest : kinds;
                const next = change(base[index]!);
                save(
                  base.map((one, at) => (at === index ? next : one)),
                  {
                    onSuccess: () => {
                      if (next.name !== kind.name) setAdded(next.name);
                    },
                  },
                );
              }}
              onRemove={() => save(kinds.filter((_one, at) => at !== index))}
            />
          ))}
        </ul>
      )}
      <div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline">
              <Plus />
              Add a pod
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {TERMINAL_PROFILE_TEMPLATES.map((template) => (
              <DropdownMenuItem key={template.name} onSelect={() => add(kindOfTemplate(template, { chatKey, unheld }))}>
                {template.name}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => add(EMPTY_TERMINAL_PROFILE)}>An empty one</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// How long an ended terminal stays
// ---------------------------------------------------------------------------

/** A number of hours. Emptied, the setting's line is taken out, and it's a day again. */
export function HoursControl({ value, changed, controlId, describedBy, invalid, save, reset, touched }: SettingControlProps) {
  const stored = String(value);
  const draft = useDraftText(stored);
  const commit = () => {
    const typed = draft.text.trim().replace(",", ".");
    if (typed === stored) draft.settle(stored);
    else if (typed === "") {
      if (changed) reset({ onSuccess: (view) => draft.settle(String(view.values["terminals.removeAfterHours"])) });
      else draft.settle(stored);
    } else if (Number.isFinite(Number(typed))) save(Number(typed), { onSuccess: () => draft.settle(String(Number(typed))) });
    else draft.settle(stored);
  };
  return (
    <div className="flex items-center gap-2">
      <Input
        id={controlId}
        inputMode="decimal"
        value={draft.text}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        autoComplete="off"
        className="h-8 w-24 md:text-sm"
        onChange={(event) => {
          if (!draft.dirty) touched();
          draft.type(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={draftKeys(commit, () => (draft.settle(stored), touched()))}
      />
      <span className="text-xs text-muted-foreground">hours</span>
    </div>
  );
}
