/**
 * AI on the settings page (PLAN.md milestone 24, "AI"): whether it's on, the chat model the agent
 * and the duplicate judge ask, the embeddings model duplicate detection compares meanings with,
 * and whether duplicate detection runs. Both models are servers that speak OpenAI's API, any of
 * them; the page suggests llama.cpp's llama-server on your own machine and asks for nothing only
 * it has. This page is the only place the models come from; the agent uses the chat model saved
 * here from the next question on.
 *
 * AI is off until I turn it on, and it's turned on with a chat model. Off, the app shows no agent
 * (meta's `ai`), no model is asked anything, and only duplicate detection's own switch is here:
 * it compares words then. The models stay saved, hidden, for when AI is on again.
 *
 * A model is picked from the server's own list: once an address is one, the api asks that
 * server for its models (with the key under the address, when there is one) and the name
 * becomes a choice among them. A server that gives no list still works: the name is typed.
 *
 * The effort (how much the model thinks, for the agent and for the duplicate judge) is one of
 * the levels the server names for that model, since they differ per model. A server that names
 * none gets the usual ones; one that names them only for a loaded model gets a button to load
 * it. What's asked of the server is in lib/model-server.ts.
 *
 * Duplicate detection has the same three fields for its embeddings model, under three steps
 * that say how a scan goes and who does each: the embeddings model, the chat model, and me.
 * The judge's effort is there too, since it's a setting of the scan; its levels are the chat
 * model's.
 *
 * A model's key goes to the api and never comes back: the page knows only whether one is saved.
 */
import { JUDGE_OFF, USUAL_EFFORTS, type AiSettingsInput, type JudgeEffort, type ReasoningEffort, type SettingsView } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useId, useState } from "react";
import { Problem } from "@/components/item-actions";
import { Field, FormActions, NO_TOKEN_CHANGE, TextField, TokenField, tokenInput, type TokenDraft } from "@/components/settings-fields";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useModelEfforts, useModelList, type Levels, type Listing } from "@/lib/model-server";
import { queryKeys, useSettings } from "@/lib/queries";
import { cn } from "@/lib/utils";

interface Draft {
  enabled: boolean;
  chat: { baseUrl: string; model: string; reasoningEffort: ReasoningEffort; judgeEffort: JudgeEffort };
  chatKey: TokenDraft;
  embeddings: { baseUrl: string; model: string };
  embeddingsKey: TokenDraft;
  duplicates: boolean;
}

function draftOf(ai: SettingsView["ai"]): Draft {
  return {
    enabled: ai.enabled,
    chat: {
      baseUrl: ai.chat?.baseUrl ?? "",
      model: ai.chat?.model ?? "",
      reasoningEffort: ai.chat?.reasoningEffort ?? "low",
      judgeEffort: ai.chat?.judgeEffort ?? "off",
    },
    chatKey: NO_TOKEN_CHANGE,
    embeddings: { baseUrl: ai.embeddings?.baseUrl ?? "", model: ai.embeddings?.model ?? "" },
    embeddingsKey: NO_TOKEN_CHANGE,
    duplicates: ai.duplicates,
  };
}

const empty = (model: { baseUrl: string; model: string }) => !model.baseUrl.trim() && !model.model.trim();

/** What the api takes. A model with neither an address nor a name is none; a key goes only when it changes. */
function inputOf(draft: Draft): AiSettingsInput {
  const chatKey = tokenInput(draft.chatKey);
  const embeddingsKey = tokenInput(draft.embeddingsKey);
  return {
    enabled: draft.enabled,
    chat: empty(draft.chat) ? null : { ...draft.chat, ...(chatKey ? { apiKey: chatKey.value } : {}) },
    embeddings: empty(draft.embeddings) ? null : { ...draft.embeddings, ...(embeddingsKey ? { apiKey: embeddingsKey.value } : {}) },
    duplicates: draft.duplicates,
  };
}

const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

const hintButton = "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** A level in words, for the names servers use; any other name shows as the server gave it. */
const EFFORT_WORDS = new Map([
  ["off", "Off"],
  ["none", "None"],
  ["minimal", "Minimal"],
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "Extra high"],
  ["max", "Max"],
]);
const effortWord = (effort: string) => EFFORT_WORDS.get(effort) ?? effort;

/**
 * An effort: one of the levels the server names for the model, or of the usual ones when it
 * doesn't say. While it isn't known which the model has (still asking, or the model isn't
 * loaded) only the level that's set shows: better no choice than one the model refuses.
 * `off` adds the duplicate judge's own "no thinking at all". A level that's set and that the
 * model doesn't have stays in the choice, marked, until I pick another.
 */
function EffortField({ label, hint, value, levels, off = false, onChange }: { label: string; hint: string; value: string; levels: Levels; off?: boolean; onChange: (value: string) => void }) {
  const known = levels.state === "named" ? levels.efforts : levels.state === "not-said" ? USUAL_EFFORTS : [];
  const offered = [...(off ? [JUDGE_OFF] : []), ...known];
  const options = offered.includes(value) ? offered : [value, ...offered];
  const missing = levels.state === "named" && !offered.includes(value);
  return (
    <Field label={label} hint={missing ? <span className="text-destructive">This model has no “{effortWord(value)}”. Pick a level it has.</span> : hint}>
      {({ id, hintId }) => (
        <Select value={value} onValueChange={onChange} disabled={options.length < 2}>
          <SelectTrigger id={id} aria-describedby={hintId} aria-invalid={missing ? true : undefined} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {effortWord(option)}
                {option === JUDGE_OFF && off ? " (quickest)" : ""}
                {missing && option === value ? " (not one of this model's)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

/** Under the two efforts: where their levels come from, and the button that has the server load the model to ask it. */
function EffortSource({ levels, onLoad }: { levels: Levels; onLoad: () => void }) {
  if (levels.state === "none") return null;
  const loadButton = (label: string) => (
    <button type="button" className={hintButton} onClick={onLoad}>
      {label}
    </button>
  );
  const loading = "The server is loading the model, to say which levels it has. A big model takes a minute.";
  return (
    <p aria-live="polite" className="text-xs text-muted-foreground">
      {levels.state === "asking" && "Asking the server which effort levels this model has…"}
      {levels.state === "not-said" && "The server doesn't say which levels this model has, so these are the usual ones. One the model doesn't have fails when it's asked."}
      {levels.state === "named" &&
        (levels.loading ? (
          loading
        ) : levels.remembered ? (
          <>
            {levels.problem ?? "The levels are the ones the server named for this model when it last had it loaded."} {loadButton("Load the model and ask again")}
          </>
        ) : levels.efforts.length > 0 ? (
          "The levels are the ones the server names for this model."
        ) : (
          "The server says this model takes no effort level."
        ))}
      {levels.state === "not-loaded" &&
        (levels.loading ? (
          loading
        ) : (
          <>
            {levels.problem ?? "The server names a model's levels only while the model is loaded, and it isn't now."} {loadButton("Load the model and ask")}
          </>
        ))}
    </p>
  );
}

/**
 * A model's name: a choice from the server's own list when it gave one, and typed otherwise, or
 * when I'd rather type it (a name the server takes but doesn't list). A saved name the server
 * doesn't list stays in the choice, marked.
 */
function ModelField({
  label,
  value,
  onChange,
  invalid,
  placeholder,
  hint,
  listing,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: string | undefined;
  placeholder: string;
  /** For a typed name, when the server says nothing more useful. */
  hint: string;
  listing: Listing;
}) {
  const [typing, setTyping] = useState(false);
  const listed = listing.state === "listed" && listing.models.length > 0 ? listing.models : null;

  if (listed && !typing) {
    const options = value && !listed.includes(value) ? [value, ...listed] : listed;
    return (
      <Field
        label={label}
        hint={
          invalid ? (
            <span className="text-destructive">{invalid}</span>
          ) : (
            <>
              From the server's own list.{" "}
              <button type="button" className={hintButton} onClick={() => setTyping(true)}>
                Type a name instead
              </button>
            </>
          )
        }
      >
        {({ id, hintId }) => (
          <Select value={value} onValueChange={onChange}>
            <SelectTrigger id={id} aria-describedby={hintId} aria-invalid={invalid ? true : undefined} className="w-full">
              <SelectValue placeholder="Choose a model" />
            </SelectTrigger>
            <SelectContent>
              {options.map((model) => (
                <SelectItem key={model} value={model}>
                  {listed.includes(model) ? model : `${model} (not in the server's list)`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
    );
  }

  const why =
    listing.state === "asking"
      ? "Asking the server for its models…"
      : listing.state === "failed"
        ? `${listing.problem} You can still type the model's name.`
        : listing.state === "listed" && !listed
          ? "The server lists no models. Type the name it takes."
          : hint;
  return (
    <TextField
      label={label}
      placeholder={placeholder}
      hint={
        listed ? (
          <>
            {hint}{" "}
            <button type="button" className={hintButton} onClick={() => setTyping(false)}>
              Choose from the server's list
            </button>
          </>
        ) : (
          why
        )
      }
      value={value}
      invalid={invalid}
      onChange={onChange}
    />
  );
}

/**
 * How a scan goes, in three steps, and who does each: the embeddings model, the chat model, and
 * me. A step whose model isn't named, or isn't asked because AI is off, says what happens without
 * it (PLAN.md section 13).
 */
function ScanSteps({ embeddings, chat, ai }: { embeddings: string; chat: string; ai: boolean }) {
  const steps = [
    {
      title: "Finds the closest",
      text: "Compares the item with every open item, and keeps the ten most alike.",
      by: !ai ? "By words only: AI is off" : embeddings ? `By meaning and by words: ${embeddings}` : "By words only: no embeddings model yet",
      missing: !ai || !embeddings,
    },
    {
      title: "Judges each one",
      text: "Says of each of the ten whether it's a duplicate, an overlap, related or different.",
      by: !ai
        ? "Nobody: AI is off, so they show by how alike their titles are"
        : chat
          ? `The chat model: ${chat}`
          : "Nobody: no chat model yet, so they show by how alike their titles are",
      missing: !ai || !chat,
    },
    {
      title: "You decide",
      text: "Duplicates and overlaps show as suggestions in the item's details. Nothing is linked or changed until you say so.",
      by: "You",
      missing: false,
    },
  ];
  return (
    <ol aria-label="How a scan works" className="grid gap-2 sm:grid-cols-3 sm:gap-5">
      {steps.map((step, index) => (
        <li key={step.title} className="relative flex flex-col gap-1.5 rounded-md bg-muted/50 p-3">
          <div className="flex items-center gap-2">
            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-medium text-background">
              {index + 1}
            </span>
            <span className="text-sm font-medium">{step.title}</span>
          </div>
          <p className="text-xs text-muted-foreground">{step.text}</p>
          <p title={step.by} className={cn("mt-auto line-clamp-2 border-t pt-1.5 text-xs break-words", step.missing ? "text-muted-foreground italic" : "font-medium")}>
            {step.by}
          </p>
          {index < steps.length - 1 && <ArrowRight aria-hidden className="absolute top-1/2 -right-[17px] hidden size-3.5 -translate-y-1/2 text-muted-foreground sm:block" />}
        </li>
      ))}
    </ol>
  );
}

const code = "rounded bg-muted px-1 py-0.5 font-mono text-[0.8125rem] text-foreground";

/** Above the form: any server that speaks OpenAI's API will do, and one to start with. */
function Suggestion() {
  return (
    <aside aria-label="Which server to use" className="flex flex-col gap-2 rounded-lg border border-dashed bg-muted/40 p-4 text-sm text-muted-foreground">
      <p>
        <span className="font-medium text-foreground">Any server that speaks OpenAI's API works here</span>, on your own machine or someone else's: give its address, its key when it asks for one, and
        pick a model from its list.
      </p>
      <p>
        A suggestion:{" "}
        <a href="https://github.com/ggml-org/llama.cpp" target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-foreground">
          llama.cpp
        </a>
        's <code className={code}>llama-server</code> on your own machine. Start it with <code className={code}>--jinja</code>, so the model can call the agent's tools, and give{" "}
        <code className={code}>http://localhost:8080/v1</code> as the address. It asks for a key only when started with <code className={code}>--api-key</code>. Duplicate detection wants an embeddings
        model too: at the same address when the server has several models, or on a second server started with <code className={code}>--embedding --pooling last</code>.
      </p>
    </aside>
  );
}

function AiForm({ view }: { view: SettingsView }) {
  const client = useQueryClient();
  const stored = draftOf(view.ai);
  const [draft, setDraft] = useState(stored);
  const changed = !same(draft, stored);
  const save = useMutation({
    mutationFn: api.saveAiSettings,
    onSuccess: (next) => {
      client.setQueryData(queryKeys.settings, next);
      // AI and duplicate detection on or off show all over the app, and in which jobs have something to do.
      void client.invalidateQueries({ queryKey: queryKeys.meta });
      void client.invalidateQueries({ queryKey: queryKeys.jobs });
      setDraft(draftOf(next.ai));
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
  const aiId = useId();
  const duplicatesId = useId();
  // A saved key is tried while I haven't typed another or said it should go.
  const savedChatKey = view.ai.chat?.apiKey && !draft.chatKey.remove ? "chat" : null;
  const savedEmbeddingsKey = view.ai.embeddings?.apiKey && !draft.embeddingsKey.remove ? "embeddings" : null;
  // With AI off the models are hidden, and their servers aren't asked anything.
  const asked = (address: string) => (draft.enabled ? address : "");
  const chatModels = useModelList(asked(draft.chat.baseUrl), draft.chatKey.text, savedChatKey);
  const efforts = useModelEfforts(asked(draft.chat.baseUrl), draft.chatKey.text, savedChatKey, draft.chat.model);
  const embeddingsModels = useModelList(asked(draft.embeddings.baseUrl), draft.embeddingsKey.text, savedEmbeddingsKey);
  const noKeyYet = view.canSave.tokens ? undefined : "Can't be saved here: sluis has no key to seal it with. Start sluis again.";
  const named = (model: { baseUrl: string; model: string }) => (model.baseUrl.trim() ? model.model.trim() : "");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={aiId} className="text-sm font-medium">
            AI
          </Label>
          <p className="text-sm text-muted-foreground">
            {draft.enabled
              ? "On: the agent answers in its sidebar, writes a new item's title and improves a description, and the chat model judges possible duplicates. What it drafts waits until you apply it."
              : "Off: sluis asks no model. There's no agent, and nothing writes for you. Duplicate detection, when it's on, compares words only. Turn it on to name a chat model."}
          </p>
        </div>
        <Switch id={aiId} checked={draft.enabled} onCheckedChange={(enabled) => set({ enabled })} />
      </div>

      {draft.enabled && <Suggestion />}
      {draft.enabled && (
        <section aria-label="Chat model" className="flex flex-col gap-4 rounded-lg border p-4">
          <header className="flex flex-col gap-1">
            <h3 className="text-sm font-medium">Chat model</h3>
            <p className="text-sm text-muted-foreground">
              {named(draft.chat) ? "Answers the agent's questions, writes for you, and judges possible duplicates." : "AI needs one: give its server's address and the model's name."}
            </p>
          </header>
          <TextField
            label="Address"
            type="url"
            placeholder="http://localhost:8080/v1"
            hint="Where the server's OpenAI API is. It usually ends in /v1."
            value={draft.chat.baseUrl}
            invalid={refused["chat.baseUrl"]}
            onChange={(baseUrl) => set({ chat: { ...draft.chat, baseUrl } })}
          />
          <TokenField
            label="Key"
            hint="For a server that asks for one. Leave it empty otherwise."
            saved={view.ai.chat?.apiKey ?? false}
            draft={draft.chatKey}
            locked={noKeyYet}
            onChange={(chatKey) => set({ chatKey })}
          />
          <ModelField
            label="Model"
            placeholder="qwen3.8-27b"
            hint="Its name as the server knows it."
            value={draft.chat.model}
            invalid={refused["chat.model"]}
            listing={chatModels}
            onChange={(model) => set({ chat: { ...draft.chat, model } })}
          />
          <EffortField
            label="Agent effort"
            hint="How much the model thinks before it answers the agent's questions. More is better at hard ones, and slower."
            value={draft.chat.reasoningEffort}
            levels={efforts.levels}
            onChange={(reasoningEffort) => set({ chat: { ...draft.chat, reasoningEffort } })}
          />
          <EffortSource levels={efforts.levels} onLoad={efforts.load} />
        </section>
      )}

      <section aria-label="Duplicate detection" className="flex flex-col gap-4 rounded-lg border p-4">
        <header className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={duplicatesId} className="text-sm font-medium">
              Duplicate detection
            </Label>
            <p className="text-sm text-muted-foreground">
              Finds work items that are the same work, in one tool or across both. It looks at one item at a time: when you select Scan for duplicates in an item's details
              {draft.enabled ? ", or when the agent looks at an item" : ""}.
            </p>
          </div>
          <Switch id={duplicatesId} checked={draft.duplicates} onCheckedChange={(duplicates) => set({ duplicates })} />
        </header>
        <ScanSteps embeddings={named(draft.embeddings)} chat={named(draft.chat)} ai={draft.enabled} />
        {draft.enabled && (
          <section aria-label="Embeddings model" className="flex flex-col gap-4">
            <header className="flex flex-col gap-1">
              <h4 className="text-sm font-medium">Embeddings model</h4>
              <p className="text-sm text-muted-foreground">{named(draft.embeddings) ? "Compares items by meaning, for the first step." : "None yet, so the first step compares words only."}</p>
            </header>
            <TextField
              label="Address"
              type="url"
              placeholder="http://localhost:8081/v1"
              hint="Where the server's OpenAI API is. The chat model's server will do, when it has an embeddings model too."
              value={draft.embeddings.baseUrl}
              invalid={refused["embeddings.baseUrl"]}
              onChange={(baseUrl) => set({ embeddings: { ...draft.embeddings, baseUrl } })}
            />
            <TokenField
              label="Key"
              hint="For a server that asks for one. Leave it empty otherwise."
              saved={view.ai.embeddings?.apiKey ?? false}
              draft={draft.embeddingsKey}
              locked={noKeyYet}
              onChange={(embeddingsKey) => set({ embeddingsKey })}
            />
            <ModelField
              label="Model"
              placeholder="qwen3-embedding-0.6b"
              hint="On llama.cpp, one it starts with --embeddings. Vectors are kept 1,024 wide: a wider one is cut, which suits a model made for that, as Qwen3-Embedding is."
              value={draft.embeddings.model}
              invalid={refused["embeddings.model"]}
              listing={embeddingsModels}
              onChange={(model) => set({ embeddings: { ...draft.embeddings, model } })}
            />
          </section>
        )}
        {draft.enabled && (
          <section aria-label="The judge" className="flex flex-col gap-4">
            <header className="flex flex-col gap-1">
              <h4 className="text-sm font-medium">The judge</h4>
              <p className="text-sm text-muted-foreground">{named(draft.chat) ? "The chat model above, for the second step." : "Nobody yet: the second step is the chat model's, and there's none above."}</p>
            </header>
            <EffortField
              label="Judge effort"
              hint="How much the chat model thinks about the ten. With the effort off that takes seconds. The levels are that model's."
              value={draft.chat.judgeEffort}
              levels={efforts.levels}
              off
              onChange={(judgeEffort) => set({ chat: { ...draft.chat, judgeEffort } })}
            />
          </section>
        )}
      </section>

      <FormActions
        changed={changed}
        saving={save.isPending}
        saved={save.isSuccess}
        problem={save.isError ? errorMessage(save.error) : null}
        onCancel={() => {
          save.reset();
          setDraft(stored);
        }}
        onSave={() => save.mutate(inputOf(draft))}
      />
    </div>
  );
}

export function AiSettings() {
  const settings = useSettings();
  if (!settings.data) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the AI settings.")} />;
    return <Skeleton className="h-72" aria-label="Loading the AI settings" />;
  }
  return <AiForm view={settings.data} />;
}
