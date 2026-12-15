/**
 * AI's own controls on the Settings page (PLAN.md milestone 24, "AI", and milestone 28): what a
 * model's name and an effort get in place of a plain field.
 *
 * A model is picked from the server's own list: once its address is set, the api asks that
 * server for its models (with the key the model's secret holds, when one is saved) and the name
 * becomes a choice among them. A server that gives no list still works: the name is typed.
 *
 * An effort (how much the model thinks, for the agent and for the duplicate judge) is one of the
 * levels the server names for the chat model, since they differ per model. A server that names
 * none gets the usual ones; one that names them only for a loaded model gets a button to load
 * it. What's asked of the server is in lib/model-server.ts. Each saves as it's picked.
 *
 * Under the chat model's name is its context, as the server says it with the levels: what the
 * agent counts a question's model calls, the cut of a tool's result and compaction with (PLAN.md
 * M32). A server that doesn't say gets the agent's own count, CONTEXT_WHEN_UNSAID.
 */
import { CONTEXT_WHEN_UNSAID, JUDGE_OFF, secretNameOf, USUAL_EFFORTS } from "@planner/core";
import { useState } from "react";
import { TextControl, type SettingControlProps } from "@/components/setting-row";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useModelEfforts, useModelList, type Levels, type SavedKey } from "@/lib/model-server";
import { useSecrets, useSetting } from "@/lib/queries";

const hint = "text-xs text-muted-foreground";
const hintButton = "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** The key the api may try at a model's server: the secret the model's key setting names, when it's saved. */
function useSavedKey(model: "chat" | "embeddings"): SavedKey | null {
  const named = secretNameOf(useSetting(model === "chat" ? "ai.chat.key" : "ai.embeddings.key").value);
  const secret = useSecrets().data?.secrets.find((one) => one.name === named);
  return secret?.saved ? { model, savedAt: secret.savedAt } : null;
}

/**
 * A model's name: a choice from the server's own list when it gave one, and typed otherwise, or
 * when I'd rather type it (a name the server takes but doesn't list). A name that's set and
 * that the server doesn't list stays in the choice, marked.
 */
export function ModelControl(props: SettingControlProps) {
  const { id, value, pending, controlId, describedBy, invalid, save } = props;
  const which = id === "ai.embeddings.model" ? "embeddings" : "chat";
  const address = useSetting(which === "chat" ? "ai.chat.address" : "ai.embeddings.address").value ?? "";
  const savedKey = useSavedKey(which);
  const listing = useModelList(address, savedKey);
  const [typing, setTyping] = useState(false);
  const shown = pending ? pending.value : value;
  const name = typeof shown === "string" ? shown : "";
  const listed = listing.state === "listed" && listing.models.length > 0 ? listing.models : null;
  // The chat model's context comes with its levels: the same question as the effort's, asked once. None for the embeddings model.
  const { levels } = useModelEfforts(address, savedKey, which === "chat" ? name : "");
  const context = <ModelContext levels={levels} />;

  if (listed && !typing) {
    const options = name && !listed.includes(name) ? [name, ...listed] : listed;
    return (
      <div className="flex flex-col gap-1.5">
        <Select
          value={name}
          onValueChange={(model) => {
            if (model !== name) save(model);
          }}
        >
          <SelectTrigger id={controlId} aria-describedby={describedBy} aria-invalid={invalid ? true : undefined} className="w-full">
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
        <p className={hint}>
          From the server's own list.{" "}
          <button type="button" className={hintButton} onClick={() => setTyping(true)}>
            Type a name instead
          </button>
        </p>
        {context}
      </div>
    );
  }

  const why =
    listing.state === "none"
      ? "Give the server's address first: its models are listed here then."
      : listing.state === "asking"
        ? "Asking the server for its models…"
        : listing.state === "failed"
          ? `${listing.problem} You can still type the model's name.`
          : !listed
            ? "The server lists no models. Type the name it takes."
            : "Its name as the server knows it.";
  return (
    <div className="flex flex-col gap-1.5">
      <TextControl {...props} placeholder={which === "chat" ? "qwen3.8-27b" : "qwen3-embedding-0.6b"} />
      <p className={hint}>
        {why}
        {listed && (
          <>
            {" "}
            <button type="button" className={hintButton} onClick={() => setTyping(false)}>
              Choose from the server's list
            </button>
          </>
        )}
      </p>
      {context}
    </div>
  );
}

const tokens = (count: number) => `${count.toLocaleString("en-US")} tokens`;

/** Under the chat model's name: the context the agent counts with, as the server says it, or what it counts when the server doesn't. */
function ModelContext({ levels }: { levels: Levels }) {
  if (levels.state === "none" || levels.state === "asking") return null;
  const unsaid = tokens(CONTEXT_WHEN_UNSAID);
  return (
    <p aria-live="polite" className={hint}>
      {levels.context
        ? `Its context is ${tokens(levels.context)}, as the server says: what a question's conversation may hold.`
        : levels.state === "not-said"
          ? `The server doesn't say this model's context, so the agent counts ${unsaid}.`
          : `The server says the model's context only while the model is loaded. Until then the agent counts what it said last, or ${unsaid}.`}
    </p>
  );
}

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

/** Under the agent's effort: where the levels come from, and the button that has the server load the model to ask it. */
function EffortSource({ levels, onLoad }: { levels: Levels; onLoad: () => void }) {
  if (levels.state === "none") return null;
  const loadButton = (label: string) => (
    <button type="button" className={hintButton} onClick={onLoad}>
      {label}
    </button>
  );
  const loading = "The server is loading the model, to say which levels it has. A big model takes a minute.";
  return (
    <p aria-live="polite" className={hint}>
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
 * An effort: one of the levels the server names for the chat model, or of the usual ones when
 * it doesn't say. While it isn't known which the model has (still asking, or the model isn't
 * loaded) only the level that's set shows: better no choice than one the model refuses. The
 * duplicate judge's has its own "no thinking at all" besides. A level that's set and that the
 * model doesn't have stays in the choice, marked, until I pick another.
 */
export function EffortControl({ id, value, pending, controlId, describedBy, invalid, save }: SettingControlProps) {
  const judge = id === "duplicates.judgeEffort";
  const address = useSetting("ai.chat.address").value ?? "";
  const model = useSetting("ai.chat.model").value ?? "";
  const { levels, load } = useModelEfforts(address, useSavedKey("chat"), model);
  const shown = String(pending ? pending.value : value);
  const known: readonly string[] = levels.state === "named" ? levels.efforts : levels.state === "not-said" ? USUAL_EFFORTS : [];
  const offered = [...(judge ? [JUDGE_OFF] : []), ...known];
  const options = offered.includes(shown) ? offered : [shown, ...offered];
  const missing = levels.state === "named" && !offered.includes(shown);
  return (
    <div className="flex flex-col gap-1.5">
      <Select
        value={shown}
        disabled={options.length < 2}
        onValueChange={(effort) => {
          if (effort !== shown) save(effort);
        }}
      >
        <SelectTrigger id={controlId} aria-describedby={describedBy} aria-invalid={invalid || missing ? true : undefined} className="w-full sm:w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {effortWord(option)}
              {option === JUDGE_OFF && judge ? " (quickest)" : ""}
              {missing && option === shown ? " (not one of this model's)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {missing && <p className="text-xs text-destructive">This model has no “{effortWord(shown)}”. Pick a level it has.</p>}
      {!judge && <EffortSource levels={levels} onLoad={load} />}
    </div>
  );
}
