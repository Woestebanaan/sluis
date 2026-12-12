/**
 * AI on the settings page (PLAN.md milestone 24, "AI", and milestone 28): whether it's on, the
 * chat model the agent and the duplicate judge ask, whether the fields of a work item have
 * their agents (PLAN.md M30; what each does is in Memories), the embeddings model duplicate
 * detection compares meanings with, and whether duplicate detection runs. Each is a setting, a row that
 * saves by itself (setting-row.tsx); a model's name and the efforts have controls of their own
 * (ai-controls.tsx). Both models are servers that speak OpenAI's API, any of them; the page
 * suggests llama.cpp's llama-server on your own machine and asks for nothing only it has.
 *
 * AI is off until I turn it on, and it's turned on only with a chat model: its address and its
 * name are set first, and "Use AI" says so under its switch when they aren't. Off, the app
 * shows no agent (meta's `ai`) and no model is asked anything on its own; duplicate detection
 * compares words then. The models stay as they're set for when AI is on again.
 *
 * Duplicate detection has its embeddings model under three steps that say how a scan goes and
 * who does each: the embeddings model, the chat model, and me. The judge's effort is there
 * too, since it's a setting of the scan; its levels are the chat model's.
 *
 * No key is here: a model's key is a secret, saved under Secrets, and its row names which.
 */
import type { SettingsValues } from "@planner/core";
import { ArrowRight } from "lucide-react";
import { Problem } from "@/components/item-actions";
import { Setting } from "@/components/setting";
import { SettingsPart } from "@/components/settings-part";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/format";
import { useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";
import { cn } from "@/lib/utils";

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

/** Above the models: any server that speaks OpenAI's API will do, and one to start with. */
function Suggestion() {
  return (
    <aside aria-label="Which server to use" className="flex flex-col gap-2 rounded-lg border border-dashed bg-muted/40 p-4 text-sm text-muted-foreground">
      <p>
        <span className="font-medium text-foreground">Any server that speaks OpenAI's API works here</span>, on your own machine or someone else's: give its address, name its key's secret when it
        asks for one, and pick a model from its list.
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

/** A model's name, once its server's address is set too: a model is there with both. */
const named = (values: SettingsValues, model: "chat" | "embeddings"): string => (values[`ai.${model}.address`] ? (values[`ai.${model}.model`] ?? "") : "");

export function AiSettings() {
  const settings = useSettings();
  if (!settings.data) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the AI settings.")} />;
    return <Skeleton className="h-72" aria-label="Loading the AI settings" />;
  }
  const values = valuesOf(settings.data);
  const [chat, embeddings] = [named(values, "chat"), named(values, "embeddings")];

  return (
    <div className="flex flex-col gap-8">
      <Setting id="ai.enabled" />

      <Suggestion />
      <SettingsPart
        section="ai"
        part="chat"
        title="Chat model"
        detail={chat ? "Answers the agent's questions, writes for you, and judges possible duplicates." : "AI needs one: give its server's address and the model's name."}
      >
        <Setting id="ai.chat.address" />
        <Setting id="ai.chat.key" />
        <Setting id="ai.chat.model" />
        <Setting id="ai.chat.effort" />
      </SettingsPart>

      <SettingsPart section="ai" part="agents" title="Field agents" detail="The agent at a field of a work item: it writes a title from the description, improves a description's wording, and suggests a value at a field you choose or set once you gave that field a memory. What each one does and keeps in mind is in Memories.">
        <Setting id="ai.memories.enabled" />
        <Setting id="ai.memories.askBeforeSaving" />
        <Setting id="ai.fieldAgents.calls" />
      </SettingsPart>

      <SettingsPart section="ai" part="duplicates" title="Duplicate detection">
        <Setting id="duplicates.enabled" />
        <ScanSteps embeddings={embeddings} chat={chat} ai={values["ai.enabled"]} />
        <section aria-label="Embeddings model" className="flex flex-col gap-5">
          <header className="flex flex-col gap-1">
            <h4 className="text-sm font-medium">Embeddings model</h4>
            <p className="text-sm text-muted-foreground">{embeddings ? "Compares items by meaning, for the first step." : "None yet, so the first step compares words only."}</p>
          </header>
          <Setting id="ai.embeddings.address" />
          <Setting id="ai.embeddings.key" />
          <Setting id="ai.embeddings.model" />
        </section>
        <section aria-label="The judge" className="flex flex-col gap-5">
          <header className="flex flex-col gap-1">
            <h4 className="text-sm font-medium">The judge</h4>
            <p className="text-sm text-muted-foreground">{chat ? "The chat model above, for the second step." : "Nobody yet: the second step is the chat model's, and there's none above."}</p>
          </header>
          <Setting id="duplicates.judgeEffort" />
        </section>
      </SettingsPart>
    </div>
  );
}
