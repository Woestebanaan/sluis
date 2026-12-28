/**
 * AI on the settings page (PLAN.md milestone 24, "AI", and milestone 28): the chat model the
 * agent and the duplicate judge ask, the memories' settings (PLAN.md M30): whether the agent
 * reads the general knowledge, whether the fields of a work item have their agents, and
 * memories.jsonc, which a button opens in this computer's editor (what each memory says is on
 * the Memories page), the skills and the MCP servers (below), the embeddings model duplicate detection
 * compares meanings with, and whether duplicate detection runs. Each is a setting, a row that
 * saves by itself (setting-row.tsx); a model's name and the efforts have controls of their own
 * (ai-controls.tsx). Both models are servers that speak OpenAI's API, any of them; the page
 * suggests llama.cpp's llama-server on your own machine, behind "Which server can I use?", and
 * asks for nothing only it has.
 *
 * There's no switch for AI (2026-12-12, at my request: "If a chat model is correctly configured
 * it should enable otherwise it should not"): it's on while the chat model has its address and
 * its name, and the chat model's heading says which it is. Off, nothing of AI is there (meta's
 * `ai`; CLAUDE.md, hard rule 10, decided 2026-12-24): this section shows only the chat model,
 * which turns it on, and duplicate detection's switch, which needs no model, since a scan
 * compares words then. The embeddings model is asked only while the chat model is set.
 *
 * Duplicate detection has its embeddings model under three steps that say how a scan goes and
 * who does each: the embeddings model, the chat model, and me. The judge's effort is there
 * too, since it's a setting of the scan; its levels are the chat model's. Under the embeddings
 * model's heading is how its embeddings are doing (lib/jobs.ts, embeddingsState): being made
 * now, or why the last run failed, with Try again. A model a server lists but won't make
 * embeddings with failed unseen until 2026-12-12; the job runs when the model changes, so this
 * says so within seconds.
 *
 * Skills and MCP servers are two parts here, after Memories (2026-12-18, at my request: "Move
 * skills and mcp under AI in the settings page"; each was a section of its own before): what
 * the agent knows, how it does a kind of task, and which servers' tools it has, together. What
 * each shows is its own file's (skills/skill-settings.tsx, mcp-servers/mcp-settings.tsx). Like
 * Memories they're there only while AI is on, for the agents and for New terminal alike.
 *
 * No key is here: a model's key is a secret, saved under Secrets, and its row names which.
 */
import type { SettingsValues } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, FileJson, RotateCw } from "lucide-react";
import { Problem } from "@/components/item-actions";
import { McpCalls, McpWarning } from "@/components/mcp-servers/mcp-settings";
import { Setting } from "@/components/setting";
import { SettingsPart } from "@/components/settings-part";
import { SkillsFromAgent } from "@/components/skills/skill-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { embeddingsState, type EmbeddingsState } from "@/lib/jobs";
import { queryKeys, useJobs, useMemories, useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";
import { cn } from "@/lib/utils";

/**
 * How a scan goes, in three steps, and who does each: the embeddings model, the chat model, and
 * me. A step whose model isn't named says what happens without it (PLAN.md section 13). Shown
 * only while AI is on, so the chat model is there.
 */
function ScanSteps({ embeddings, chat, failed }: { embeddings: string; chat: string; failed: boolean }) {
  const steps = [
    {
      title: "Finds the closest",
      text: "Compares the item with every open item, and keeps the ten most alike.",
      by: !embeddings ? "By words only: no embeddings model yet" : failed ? "By words only for now: the embeddings couldn't be made" : `By meaning and by words: ${embeddings}`,
      missing: !embeddings || failed,
    },
    {
      title: "Judges each one",
      text: "Says of each of the ten whether it's a duplicate, an overlap, related or different.",
      by: `The chat model: ${chat}`,
      missing: false,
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

/**
 * Above the models: any server that speaks OpenAI's API will do, and one to start with. Closed
 * once there's a chat model, which no longer needs it; open until then.
 */
function Suggestion({ open }: { open: boolean }) {
  return (
    <details open={open} className="group rounded-lg border border-dashed bg-muted/40 text-sm text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 font-medium text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90" />
        Which server can I use?
      </summary>
      <div className="flex flex-col gap-2 px-3 pb-3">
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
      </div>
    </details>
  );
}

/**
 * How the embeddings are doing, under the embeddings model's heading: nothing while all is
 * well, a line while they're made, and why the last run failed, with a way to try again (after
 * the server was started otherwise, say, which changes no setting here).
 */
function EmbeddingsDoing({ doing }: { doing: EmbeddingsState }) {
  const client = useQueryClient();
  const again = useMutation({ mutationFn: () => api.runJob("embeddings"), onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.jobs }) });
  if (doing.state === "quiet") return null;
  if (doing.state === "working") {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Making the embeddings now…
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      <p className="min-w-48 flex-1">The embeddings couldn't be made, so scans compare words only. {doing.problem}</p>
      <Button type="button" size="sm" variant="outline" className="shrink-0 text-foreground" disabled={again.isPending} onClick={() => again.mutate()}>
        <RotateCw />
        Try again
      </Button>
      {again.isError && <p className="basis-full text-xs">{errorMessage(again.error)}</p>}
    </div>
  );
}

/** A model's name, once its server's address is set too: a model is there with both. */
const named = (values: SettingsValues, model: "chat" | "embeddings"): string => {
  const [address, name] = model === "chat" ? (["ai.chat.address", "ai.chat.model"] as const) : (["ai.duplicates.embeddingsAddress", "ai.duplicates.embeddingsModel"] as const);
  return values[address] ? (values[name] ?? "") : "";
};

export function AiSettings() {
  const settings = useSettings();
  const jobs = useJobs();
  if (!settings.data) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the AI settings.")} />;
    return <Skeleton className="h-72" aria-label="Loading the AI settings" />;
  }
  const values = valuesOf(settings.data);
  // While AI is off there's no embeddings model either: none is asked (core's aiSettingsOf).
  const chat = named(values, "chat");
  const embeddings = chat ? named(values, "embeddings") : "";
  const doing = embeddingsState(
    jobs.data?.jobs.find((job) => job.key === "embeddings"),
    { on: values["ai.duplicates.enabled"], model: embeddings },
  );

  return (
    <div className="flex flex-col gap-6">
      <Suggestion open={!chat} />
      <SettingsPart
        section="ai"
        part="chat"
        badge={<Badge variant={chat ? "secondary" : "outline"}>{chat ? "AI is on" : "AI is off"}</Badge>}
        detail={chat ? "Answers the agent's questions, writes for you, and judges possible duplicates." : "AI is on once this model is set: its server's address, and its name."}
      >
        <Setting id="ai.chat.address" />
        <Setting id="ai.chat.key" />
        <Setting id="ai.chat.model" />
        <Setting id="ai.chat.effort" />
        <Setting id="ai.chat.compaction" />
      </SettingsPart>

      {/* The rest is for a model: there only while AI is on (hard rule 10). */}
      {chat && <AiParts />}

      <SettingsPart section="ai" part="duplicates">
        <Setting id="ai.duplicates.enabled" />
        {chat ? (
          <>
            <ScanSteps embeddings={embeddings} chat={chat} failed={doing.state === "failed"} />
            <section aria-label="Embeddings model" className="flex flex-col gap-5">
              <header className="flex flex-col gap-1">
                <h4 className="text-sm font-medium">Embeddings model</h4>
                <p className="text-sm text-muted-foreground">{embeddings ? "Compares items by meaning, for the first step." : "None yet, so the first step compares words only."}</p>
              </header>
              <EmbeddingsDoing doing={doing} />
              <Setting id="ai.duplicates.embeddingsAddress" />
              <Setting id="ai.duplicates.embeddingsKey" />
              <Setting id="ai.duplicates.embeddingsModel" />
            </section>
            <section aria-label="The judge" className="flex flex-col gap-5">
              <header className="flex flex-col gap-1">
                <h4 className="text-sm font-medium">The judge</h4>
                <p className="text-sm text-muted-foreground">The chat model above, for the second step.</p>
              </header>
              <Setting id="ai.duplicates.judgeEffort" />
            </section>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">While AI is off, a scan compares titles and words. With a chat model, it compares meanings too and judges each pair.</p>
        )}
      </SettingsPart>
    </div>
  );
}

/** Memories, Skills and MCP servers: for the agents and their tools, so there only while AI is on. */
function AiParts() {
  return (
    <>
      <SettingsPart
        section="ai"
        part="memories"
        detail={
          <>
            What the agent keeps between conversations: the general knowledge, and what each field's agent does. Change them on the{" "}
            <Link to="/memories" className={TEXT_LINK}>
              Memories page
            </Link>
            , or as text in memories.jsonc.
          </>
        }
      >
        <Setting id="ai.memories.knowledge" />
        <Setting id="ai.memories.enabled" />
        <Setting id="ai.memories.askBeforeSaving" />
        <Setting id="ai.memories.fieldAgentCalls" />
        <MemoriesFile />
      </SettingsPart>

      <SettingsPart section="ai" part="skills" detail="A skill tells the agent in the sidebar how a kind of task is done. The agent does as a skill says, so read one before you switch it on.">
        <SkillsFromAgent />
        <Setting id="ai.skills.enabled" />
        <Setting id="ai.skills.on" />
        <Setting id="ai.skills.askBeforeSaving" />
      </SettingsPart>

      <SettingsPart
        section="ai"
        part="mcp"
        detail="Servers whose tools sluis's agents can use beside their own, and that New terminal can give a terminal. sluis starts one that has a command; one at an address runs where you started it. sluis's own is built in, for other MCP clients and terminals."
      >
        <McpWarning />
        <Setting id="ai.mcp.servers" />
        <Setting id="ai.mcp.tools" />
        <Setting id="ai.mcp.sluisToolsOff" />
        <McpCalls />
      </SettingsPart>
    </>
  );
}

/** A link in a line of the page's own words. */
const TEXT_LINK = "rounded-sm text-foreground underline decoration-muted-foreground/40 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/**
 * memories.jsonc as a row among the settings: where it is, and Open memories.jsonc, which hands
 * it to this computer's editor (made first when there's none yet). Where sluis can't open a
 * file, only where it is.
 */
function MemoriesFile() {
  const memories = useMemories();
  const open = useMutation({ mutationFn: api.openMemoriesFile });
  const file = memories.data?.file;
  return (
    <div role="group" aria-label="memories.jsonc" className="flex flex-col gap-1.5 pl-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
          <p className="text-sm font-medium">memories.jsonc</p>
          <p className="text-xs text-muted-foreground">
            The file the memories are kept in. <span className="font-mono wrap-anywhere">{file?.path ?? "…"}</span>
          </p>
        </div>
        {file?.canOpen && (
          <Button type="button" size="sm" variant="outline" disabled={open.isPending} title={`Edit the memories as text, in your editor: ${file.path}`} onClick={() => open.mutate()}>
            <FileJson /> Open memories.jsonc
          </Button>
        )}
      </div>
      <Problem text={open.isError ? errorMessage(open.error) : memories.isError ? errorMessage(memories.error, "Couldn't read where memories.jsonc is.") : null} />
    </div>
  );
}
