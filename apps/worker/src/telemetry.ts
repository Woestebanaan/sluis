/**
 * The worker's spans and metrics (docs/notes/observability.md). Names follow OpenTelemetry's
 * semantic conventions where they have one: a job run is a messaging "process" operation on
 * its pg-boss queue, and a call to the embeddings model a GenAI "embeddings" operation (the
 * judge's chat calls get theirs from TanStack AI's otel middleware). What's this app's own
 * sits under `sluis.`: what a sync read, what the embeddings job did, and how each scan for
 * duplicates went.
 *
 * Instruments come from the meter startTelemetry made, so `workerTelemetry` runs after it.
 */
import type { Source } from "@planner/core";
import { errorType, inSpan, markFailed, SpanKind, type Attributes, type Meter, type Tracer } from "@planner/telemetry";
import { ATTR_ERROR_TYPE, ATTR_SERVER_ADDRESS, ATTR_SERVER_PORT } from "@opentelemetry/semantic-conventions";
import {
  ATTR_GEN_AI_OPERATION_NAME,
  ATTR_GEN_AI_PROVIDER_NAME,
  ATTR_GEN_AI_REQUEST_MODEL,
  ATTR_GEN_AI_TOKEN_TYPE,
  ATTR_GEN_AI_USAGE_INPUT_TOKENS,
  ATTR_MESSAGING_DESTINATION_NAME,
  ATTR_MESSAGING_OPERATION_NAME,
  ATTR_MESSAGING_OPERATION_TYPE,
  ATTR_MESSAGING_SYSTEM,
  METRIC_GEN_AI_CLIENT_OPERATION_DURATION,
  METRIC_GEN_AI_CLIENT_TOKEN_USAGE,
  METRIC_MESSAGING_PROCESS_DURATION,
} from "@opentelemetry/semantic-conventions/incubating";
import type { Embed } from "./models";
import type { SyncSummary } from "./jobs";

/** llama.cpp's server, which both models run on. Not one of the semantic conventions' well-known providers, so named as itself. */
const LLAMA_CPP = "llama.cpp";

/** Seconds; jobs take from milliseconds (a poll with nothing new) to hours (a first full sync). */
const JOB_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 14_400];

export function workerTelemetry(tracer: Tracer, meter: Meter) {
  const jobDuration = meter.createHistogram(METRIC_MESSAGING_PROCESS_DURATION, {
    unit: "s",
    description: "Duration of processing operation.",
    advice: { explicitBucketBoundaries: JOB_BUCKETS },
  });
  // The same instruments the judge's TanStack middleware creates on this meter, described the
  // same way so they're one metric; their buckets come from a view (packages/telemetry).
  const genAiDuration = meter.createHistogram(METRIC_GEN_AI_CLIENT_OPERATION_DURATION, { unit: "s", description: "GenAI client operation duration" });
  const genAiTokens = meter.createHistogram(METRIC_GEN_AI_CLIENT_TOKEN_USAGE, { unit: "{token}", description: "GenAI client token usage" });
  const syncItems = meter.createCounter("sluis.sync.items", { unit: "{item}", description: "Work items a sync read, changed, saw removed, or forgot as finished long ago." });
  const syncRuns = meter.createCounter("sluis.sync.runs", { unit: "{run}", description: "Syncs of one project, by how they ended." });
  const embeddingItems = meter.createCounter("sluis.embeddings.items", { unit: "{item}", description: "Items the embeddings job embedded, found unchanged, or dropped as done or removed." });
  const verdicts = meter.createCounter("sluis.duplicates.verdicts", { unit: "{pair}", description: "Pairs the judge gave a verdict in a scan." });
  const scans = meter.createCounter("sluis.duplicates.scans", { unit: "{scan}", description: "Scans of one item's duplicates, by how they ended." });
  const scanDuration = meter.createHistogram("sluis.duplicates.scan.duration", {
    unit: "s",
    description: "How long a scan took to find the closest items, and the judge to give its verdicts.",
    advice: { explicitBucketBoundaries: [0.1, 0.25, 0.5, 1, 2, 4, 6, 8, 10, 15, 20, 30, 60] },
  });

  return {
    tracer,

    /**
     * One job run: a "process {queue}" consumer span, as the messaging conventions name it,
     * and its duration in messaging.process.duration, with error.type when it failed.
     */
    job<T>(queue: string, run: () => Promise<T>): Promise<T> {
      const attributes: Attributes = {
        [ATTR_MESSAGING_SYSTEM]: "pg-boss",
        [ATTR_MESSAGING_DESTINATION_NAME]: queue,
        [ATTR_MESSAGING_OPERATION_NAME]: "process",
      };
      const started = performance.now();
      let failure: string | undefined;
      return inSpan(tracer, `process ${queue}`, { ...attributes, [ATTR_MESSAGING_OPERATION_TYPE]: "process" }, run, SpanKind.CONSUMER)
        .catch((error: unknown) => {
          failure = errorType(error);
          throw error;
        })
        .finally(() => jobDuration.record((performance.now() - started) / 1000, { ...attributes, ...(failure ? { [ATTR_ERROR_TYPE]: failure } : {}) }));
    },

    sync(kind: "poll" | "full" | "item", summary: SyncSummary): void {
      for (const project of summary.projects) {
        if (project.busy) continue;
        const where = projectAttributes(project.source, project.project, kind);
        for (const [change, count] of Object.entries({ read: project.read, changed: project.changed, removed: project.removed, forgotten: project.forgotten })) {
          if (count > 0) syncItems.add(count, { ...where, "sluis.sync.change": change });
        }
        syncRuns.add(1, { ...where, "sluis.outcome": project.error ? "failed" : "succeeded" });
      }
    },

    embeddings({ embedded, unchanged, dropped }: { embedded: number; unchanged: number; dropped: number }): void {
      for (const [outcome, count] of Object.entries({ embedded, unchanged, dropped })) if (count > 0) embeddingItems.add(count, { "sluis.embeddings.outcome": outcome });
    },

    /** A scan, and when it got that far, how long its search and its judge took. */
    scanned(outcome: "succeeded" | "failed" | "refused" | "unjudged", scan?: { judged: number; unchanged: boolean; searchMs: number; judgeMs: number }): void {
      scans.add(1, { "sluis.outcome": outcome });
      if (!scan) return;
      scanDuration.record(scan.searchMs / 1000, { "sluis.duplicates.phase": "search" });
      if (!scan.unchanged && scan.judged > 0) {
        scanDuration.record(scan.judgeMs / 1000, { "sluis.duplicates.phase": "judge" });
        verdicts.add(scan.judged);
      }
    },

    /**
     * The embeddings model as a GenAI client: an "embeddings {model}" client span, its duration
     * and its input tokens, as the GenAI conventions name them. Texts never go on the span.
     */
    embed(settings: { baseUrl: string; model: string }, embed: (texts: string[]) => Promise<{ vectors: number[][]; inputTokens?: number | undefined }>): Embed {
      const url = new URL(settings.baseUrl);
      const attributes: Attributes = {
        [ATTR_GEN_AI_OPERATION_NAME]: "embeddings",
        [ATTR_GEN_AI_PROVIDER_NAME]: LLAMA_CPP,
        [ATTR_GEN_AI_REQUEST_MODEL]: settings.model,
        [ATTR_SERVER_ADDRESS]: url.hostname,
        [ATTR_SERVER_PORT]: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
      };
      return (texts) =>
        tracer.startActiveSpan(`embeddings ${settings.model}`, { kind: SpanKind.CLIENT, attributes: { ...attributes, "sluis.embeddings.texts": texts.length } }, async (span) => {
          const started = performance.now();
          let failure: string | undefined;
          try {
            const { vectors, inputTokens } = await embed(texts);
            if (inputTokens !== undefined) {
              span.setAttribute(ATTR_GEN_AI_USAGE_INPUT_TOKENS, inputTokens);
              genAiTokens.record(inputTokens, { ...attributes, [ATTR_GEN_AI_TOKEN_TYPE]: "input" });
            }
            return vectors;
          } catch (error) {
            failure = errorType(error);
            markFailed(span, error);
            throw error;
          } finally {
            genAiDuration.record((performance.now() - started) / 1000, { ...attributes, ...(failure ? { [ATTR_ERROR_TYPE]: failure } : {}) });
            span.end();
          }
        });
    },
  };
}

function projectAttributes(source: Source, project: string, kind: string): Attributes {
  return { "sluis.tool": source, "sluis.project": project, "sluis.sync.kind": kind };
}
