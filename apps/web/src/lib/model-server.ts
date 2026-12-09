/**
 * What the settings page asks a model server while I fill in the models under AI (PLAN.md milestone 24;
 * components/ai-settings.tsx): which models it has, and which effort levels a model has. Both
 * go through the api (apps/api/src/model-list.ts), once the typing has stood still, and nothing
 * here is kept beyond the form.
 *
 * A key I typed goes along; otherwise `savedKey` names the saved key the api may try (the chat
 * model's or the embeddings model's), which it does at the address that key was saved with only.
 */
import type { ModelEfforts } from "@planner/core";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useDebounced } from "@/lib/use-debounced";

/** What a model server said when asked for its models. `asking`: asked again, with what it said before still shown. */
export type Listing = { state: "none" } | { state: "asking" } | { state: "listed"; models: string[]; asking: boolean } | { state: "failed"; problem: string; asking: boolean };
const NOT_ASKED: Listing = { state: "none" };
const ASKING: Listing = { state: "asking" };
/** What the api takes for an address (core's settings.ts). Anything else isn't asked about. */
const ADDRESS = /^https?:\/\/[^\s/]+(\/\S*)?$/;

/** Which saved key the api may try, when there is one and none was typed. */
export type SavedKey = "chat" | "embeddings" | null;

const tidy = (address: string) => address.trim().replace(/\/+$/, "");
/** The key to ask with: the typed one, or the saved one when there is one and nothing was typed. */
const keyOf = (typed: string, saved: SavedKey) => (typed ? { apiKey: typed } : saved ? { savedKey: saved } : {});

/** The models the server at `address` has. */
export function useModelList(address: string, typedKey: string, savedKey: SavedKey): Listing {
  const baseUrl = tidy(address);
  const apiKey = typedKey.trim();
  const question = JSON.stringify([baseUrl, apiKey, savedKey]);
  const settled = useDebounced(question, 400);
  const [answer, setAnswer] = useState<{ question: string; baseUrl: string; listing: Listing } | null>(null);

  useEffect(() => {
    const [url, key, saved] = JSON.parse(settled) as [string, string, SavedKey];
    if (!ADDRESS.test(url)) return;
    const abort = new AbortController();
    const keep = (listing: Listing) => {
      if (!abort.signal.aborted) setAnswer({ question: settled, baseUrl: url, listing });
    };
    api
      .listModels({ baseUrl: url, ...keyOf(key, saved) }, abort.signal)
      .then((list) => keep("models" in list ? { state: "listed", models: list.models, asking: false } : { state: "failed", problem: list.problem, asking: false }))
      .catch((error: unknown) => keep({ state: "failed", problem: errorMessage(error, "Couldn't ask the server for its models."), asking: false }));
    return () => abort.abort();
  }, [settled]);

  if (!ADDRESS.test(baseUrl)) return NOT_ASKED;
  if (!answer || answer.baseUrl !== baseUrl) return ASKING;
  if (answer.question === question || answer.listing.state === "none" || answer.listing.state === "asking") return answer.listing;
  // The same server, asked again with another key: what it said stays until it answers.
  return { ...answer.listing, asking: true };
}

/**
 * What a model server said about a model's effort levels.
 * - "named": the levels it names for the model, lowest first; none when the model takes no
 *   effort. `remembered`: the model isn't loaded now, and these are from the last time it was.
 * - "not-loaded": it names them only while the model is loaded, it isn't, and it never said.
 * - "not-said": this server doesn't tell, as most don't.
 *
 * While the model isn't loaded, `load()` has the server load it and asks again: `loading` while
 * that runs, `problem` when it didn't work.
 */
export type Levels =
  | { state: "none" }
  | { state: "asking" }
  | { state: "named"; efforts: string[]; remembered: boolean; loading: boolean; problem?: string | undefined }
  | { state: "not-loaded"; loading: boolean; problem?: string | undefined }
  | { state: "not-said" };
const NO_LEVELS: Levels = { state: "none" };
const ASKING_LEVELS: Levels = { state: "asking" };

const levelsOf = (said: ModelEfforts): Levels =>
  "efforts" in said
    ? { state: "named", efforts: said.efforts, remembered: said.remembered ?? false, loading: false, problem: said.problem }
    : said.unknown === "not-loaded"
      ? { state: "not-loaded", loading: false, problem: said.problem }
      : { state: "not-said" };

/**
 * The effort levels `model` has on the server at `address`, and `load`, which has the server
 * load the model first. That one is only for a button: loading takes the server's memory, and
 * can push out a model it's busy with.
 */
export function useModelEfforts(address: string, typedKey: string, savedKey: SavedKey, model: string): { levels: Levels; load: () => void } {
  const baseUrl = tidy(address);
  const apiKey = typedKey.trim();
  const name = model.trim();
  const question = JSON.stringify([baseUrl, apiKey, savedKey, name]);
  const settled = useDebounced(question, 400);
  // By question, so an answer that comes late lands on the question it was for.
  const [answers, setAnswers] = useState<Record<string, Levels>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const askable = ADDRESS.test(baseUrl) && name !== "";

  useEffect(() => {
    const [url, key, saved, asked] = JSON.parse(settled) as [string, string, SavedKey, string];
    if (!ADDRESS.test(url) || !asked) return;
    const abort = new AbortController();
    const keep = (levels: Levels) => {
      if (!abort.signal.aborted) setAnswers((all) => ({ ...all, [settled]: levels }));
    };
    api
      .modelEfforts({ baseUrl: url, model: asked, ...keyOf(key, saved) }, abort.signal)
      .then((said) => keep(levelsOf(said)))
      // The list of models above already says when the server can't be reached.
      .catch(() => keep({ state: "not-said" }));
    return () => abort.abort();
  }, [settled]);

  const load = () => {
    if (!askable || loading !== null) return;
    const asked = question;
    setLoading(asked);
    api
      .modelEfforts({ baseUrl, model: name, load: true, ...keyOf(apiKey, savedKey) })
      .then((said) => levelsOf(said))
      .catch((error: unknown): Levels => ({ state: "not-loaded", loading: false, problem: errorMessage(error, "Couldn't ask the server to load the model.") }))
      .then((levels) => {
        setAnswers((all) => ({ ...all, [asked]: levels }));
        setLoading(null);
      });
  };

  if (!askable) return { levels: NO_LEVELS, load };
  const answer = answers[question];
  if (!answer) return { levels: ASKING_LEVELS, load };
  if (answer.state === "not-loaded" || answer.state === "named") return { levels: { ...answer, loading: loading === question }, load };
  return { levels: answer, load };
}
