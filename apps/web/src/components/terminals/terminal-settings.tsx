/**
 * Terminals on the Settings page (PLAN.md M31): the switch for terminals as a whole, the
 * clusters they may run on, the kinds of terminal New terminal offers, the folders whose files
 * may be copied in, and how long an ended one stays.
 *
 * A cluster isn't set up here. sluis uses kubectl's own sign-in: the contexts of its file
 * (~/.kube/config) are listed, and one is switched on. Nothing of a sign-in is kept or shown.
 *
 * A PROTOTYPE, to look at: it draws sample values, saves nothing and reaches no cluster. None
 * of it is a setting yet, so the search and Changed don't know it. It goes when M31's settings
 * are built.
 */
import { cn } from "cn";
import { ChevronDown, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { SettingsPart } from "@/components/settings-part";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { dayDate } from "@/lib/format";

/** A context of kubectl's file, as its line shows it: where it is, how it signs in (never the sign-in itself), and whether terminals may run there. */
interface SampleContext {
  name: string;
  server: string;
  namespace: string;
  signIn: string;
  /** The day its token says it runs out, when it signs in with one. */
  runsOut?: string;
  on: boolean;
  /** Why it can't be switched on. */
  cant?: string;
}
const CONTEXTS: SampleContext[] = [
  { name: "homelab", server: "https://k8s.example.com", namespace: "sluis", signIn: "Signs in with a token and a client certificate.", runsOut: "2027-01-06", on: true },
  { name: "minikube", server: "https://192.168.105.2:8443", namespace: "default", signIn: "Signs in with a client certificate.", on: true },
  { name: "work-aks", server: "https://work-aks.example.net", namespace: "default", signIn: "Signs in with a program, kubelogin.", on: false, cant: "sluis doesn't run one yet." },
];

/** A kind of terminal: what New terminal offers under Start. */
interface SampleKind {
  name: string;
  image: string;
  setup: string;
  command: string;
  secrets: { as: string; from: string }[];
  network: string;
  longest: string;
}
const KINDS: SampleKind[] = [
  {
    name: "Claude Code",
    image: "registry.example.com/dev/node:22",
    setup: "npm install -g @anthropic-ai/claude-code",
    command: 'claude "Read /sluis/task.md and start on it"',
    secrets: [{ as: "CLAUDE_CODE_OAUTH_TOKEN", from: "claude.subscription" }],
    network: "DNS and 160.79.104.0/23 on 443",
    longest: "4 hours",
  },
  {
    name: "Qwen Code",
    image: "registry.example.com/dev/node:22",
    setup: "npm install -g @qwen-code/qwen-code",
    command: 'qwen "Read /sluis/task.md and start on it"',
    secrets: [{ as: "OPENAI_API_KEY", from: "llama.key" }],
    network: "DNS and 10.0.4.12 on 9931",
    longest: "4 hours",
  },
  { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "None", longest: "No limit" },
];
const FOLDERS = ["~/repos/shop", "~/repos/payments"];

/** A row as the page's own rows are laid out (setting-row.tsx), without a setting behind it. */
function Row({ title, description, beside, children }: { title: string; description: string; beside?: ReactNode; children?: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-1.5 pl-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">{title}</span>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {beside && <div className="flex shrink-0 items-center gap-2">{beside}</div>}
      </div>
      {children}
    </div>
  );
}

/** A line of a cluster or of a kind: its name, one short sentence, and its field. */
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[9.5rem_1fr]">
      <span className="pt-1.5 text-sm font-medium">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">
        {children}
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

const Text = ({ value, mono = false }: { value: string; mono?: boolean }) => <Input readOnly defaultValue={value} aria-label={value} className={cn("h-8 md:text-sm", mono && "font-mono md:text-xs")} />;

/** One of a list that opens: a kind of terminal. Closed, it's a line. */
function Entry({ name, badge, line, open: openAtFirst = false, children }: { name: string; badge?: ReactNode; line: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(openAtFirst);
  return (
    <div className="rounded-lg border">
      <button type="button" aria-expanded={open} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left outline-none hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => setOpen(!open)}>
        <span className="text-sm font-medium">{name}</span>
        {badge}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{line}</span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="flex flex-col gap-3 border-t px-3 py-3">{children}</div>}
    </div>
  );
}

/** A context of kubectl's file: switched on, terminals may run there. */
function Context({ context }: { context: SampleContext }) {
  return (
    <li className="flex items-start gap-3 rounded-lg border px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{context.name}</span>
          {context.on && <Badge variant="secondary">Answers</Badge>}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          <span className="font-mono">{context.server}</span>, namespace <span className="font-mono">{context.namespace}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          {context.signIn}
          {context.runsOut && ` The token runs out ${dayDate(context.runsOut)}.`}
          {context.cant && ` ${context.cant}`}
        </p>
      </div>
      <Switch defaultChecked={context.on} disabled={context.cant !== undefined} aria-label={`Terminals on ${context.name}`} className="mt-1" />
    </li>
  );
}

function Kind({ kind, open }: { kind: SampleKind; open: boolean }) {
  const secrets = kind.secrets.length === 0 ? "no secret" : kind.secrets.length === 1 ? "1 secret" : `${kind.secrets.length} secrets`;
  return (
    <Entry name={kind.name} line={`${kind.image}, ${secrets}`} open={open}>
      <Field label="Image">
        <Text value={kind.image} mono />
      </Field>
      <Field label="Setup" hint="Runs in the container before the command.">
        <Text value={kind.setup} mono />
      </Field>
      <Field label="Command">
        <Text value={kind.command} mono />
      </Field>
      {/* Added is in: what's listed goes into every terminal of this kind, and nothing else of Secrets does. */}
      <Field label="Secrets" hint="Every terminal of this kind gets these, and no other secret.">
        {kind.secrets.map((secret) => (
          <div key={secret.as} className="flex items-center gap-2 pt-1.5 text-sm">
            <span className="font-mono text-xs">{secret.as}</span>
            <span className="text-xs text-muted-foreground">from {secret.from}</span>
            <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Take ${secret.as} out of ${kind.name}`}>
              <X />
            </Button>
          </div>
        ))}
        <Button type="button" variant="ghost" size="xs" className="self-start text-muted-foreground">
          Add a secret…
        </Button>
      </Field>
      <Field label="Network" hint="What it may reach. Nothing else gets out.">
        <Text value={kind.network} />
      </Field>
      <Field label="Longest run" hint="After that the cluster ends it.">
        <Text value={kind.longest} />
      </Field>
    </Entry>
  );
}

const Add = ({ children }: { children: ReactNode }) => (
  <div>
    <Button type="button" size="sm" variant="outline">
      <Plus />
      {children}
    </Button>
  </div>
);

export function TerminalSettings() {
  return (
    <div className="flex flex-col gap-6">
      <Row title="Terminals" description="Whether sluis has terminals: the menu's button, the page, and the agent proposing one." beside={<Switch defaultChecked aria-label="Terminals" />} />
      <SettingsPart section="terminals" part="clusters" title="Clusters" detail="Where terminals may run: the clusters kubectl is signed in to, from its own file, ~/.kube/config. sluis keeps no copy of a sign-in.">
        <ul className="flex flex-col gap-2">
          {CONTEXTS.map((context) => (
            <Context key={context.name} context={context} />
          ))}
        </ul>
        <p className="pl-4 text-xs text-muted-foreground">For one that isn&apos;t listed, sign in to it with kubectl.</p>
      </SettingsPart>
      <SettingsPart section="terminals" part="kinds" title="Kinds of terminal" detail="What New terminal offers under Start.">
        <div className="flex flex-col gap-2">
          {KINDS.map((kind, index) => (
            <Kind key={kind.name} kind={kind} open={index === 0} />
          ))}
        </div>
        <Add>Add a kind</Add>
      </SettingsPart>
      <SettingsPart section="terminals" part="folders" title="Folders" detail="Whose files may be copied into a terminal. Yours stay as they are.">
        <ul className="flex flex-col gap-1 pl-4">
          {FOLDERS.map((folder) => (
            <li key={folder} className="flex items-center gap-2 text-sm">
              <span className="font-mono text-xs">{folder}</span>
              <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Take ${folder} away`}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
        <Add>Add a folder</Add>
      </SettingsPart>
      <Row title="Remove an ended terminal after" description="Its container goes, and its files with it.">
        <Input readOnly defaultValue="1 day" aria-label="Remove an ended terminal after" className="h-8 w-32 md:text-sm" />
      </Row>
    </div>
  );
}
