/**
 * What the settings page asks a model server under AI (PLAN.md milestones 24 and 28;
 * components/ai-controls.tsx): which models it has, and which effort levels a model has, with
 * its context. Both go through the api (apps/api/src/model-list.ts), for the address that's set,
 * and nothing here is kept beyond the page: the answers are shared by the rows that show them,
 * so the agent's effort, the judge's, the context under the model's name and the tools' share
 * under MCP servers (PLAN.md M32) go by one answer.
 *
 * The page never has a key. `savedKey` names the saved key the api may try (the chat model's or
 * the embeddings model's secret), which it does at the address that key's setting is used with
 * only; `savedAt` is when that secret was saved, so a key that was replaced is tried anew.
 */
import { CONTEXT_WHEN_UNSAID, secretNameOf, type ModelEfforts } from "@planner/core";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useSecrets, useSetting } from "@/lib/queries";

/** What a model server said when asked for its models. `asking`: asked again, with what it said before still shown. */
export type Listing = { state: "none" } | { state: "asking" } | { state: "listed"; models: string[]; asking: boolean } | { state: "failed"; problem: string; asking: boolean };
/** What the api takes for an address (core's settings.ts). Anything else isn't asked about. */
const ADDRESS = /^https?:\/\/[^\s/]+(\/\S*)?$/;

/** Which saved key the api may try, and when it was saved. */
export interface SavedKey {
  model: "chat" | "embeddings";
  savedAt: string | null;
}

/** The key the api may try at a model's server: the secret the model's key setting names, when it's saved. */
export function useSavedKey(model: "chat" | "embeddings"): SavedKey | null {
  const named = secretNameOf(useSetting(model === "chat" ? "ai.chat.key" : "ai.duplicates.embeddingsKey").value);
  const secret = useSecrets().data?.secrets.find((one) => one.name === named);
  return secret?.saved ? { model, savedAt: secret.savedAt } : null;
}

const tidy = (address: string) => address.trim().replace(/\/+$/, "");
const keyOf = (saved: SavedKey | null) => (saved ? { savedKey: saved.model } : {});
const SERVER = "model-server";

/** The models the server at `address` has. `savedKey` is null when no key is saved for this model. */
export function useModelList(address: string, savedKey: SavedKey | null): Listing {
  const baseUrl = tidy(address);
  const askable = ADDRESS.test(baseUrl);
  const asked = useQuery({
    queryKey: [SERVER, "models", baseUrl, savedKey],
    queryFn: ({ signal }) => api.listModels({ baseUrl, ...keyOf(savedKey) }, signal),
    enabled: askable,
    retry: false,
    staleTime: 30_000,
  });
  if (!askable) return { state: "none" };
  if (asked.data) return "models" in asked.data ? { state: "listed", models: asked.data.models, asking: asked.isFetching } : { state: "failed", problem: asked.data.problem, asking: asked.isFetching };
  if (asked.isError) return { state: "failed", problem: errorMessage(asked.error, "Couldn't ask the server for its models."), asking: asked.isFetching };
  return { state: "asking" };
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
  | { state: "named"; efforts: string[]; remembered: boolean; loading: boolean; problem?: string | undefined; context?: number | undefined }
  | { state: "not-loaded"; loading: boolean; problem?: string | undefined; context?: number | undefined }
  | { state: "not-said"; context?: number | undefined };

/** `context`: the tokens the server said the model's conversation may hold, which comes with its levels. */
const levelsOf = (said: ModelEfforts, loading: boolean): Levels =>
  "efforts" in said
    ? { state: "named", efforts: said.efforts, remembered: said.remembered ?? false, loading, problem: said.problem, context: said.context }
    : said.unknown === "not-loaded"
      ? { state: "not-loaded", loading, problem: said.problem, context: said.context }
      : { state: "not-said", context: said.context };

/**
 * The effort levels `model` has on the server at `address`, and `load`, which has the server
 * load the model first. That one is only for a button: loading takes the server's memory, and
 * can push out a model it's busy with.
 */
export function useModelEfforts(address: string, savedKey: SavedKey | null, model: string): { levels: Levels; load: () => void } {
  const client = useQueryClient();
  const baseUrl = tidy(address);
  const name = model.trim();
  const askable = ADDRESS.test(baseUrl) && name !== "";
  const queryKey = [SERVER, "efforts", baseUrl, savedKey, name];
  const loadKey = [SERVER, "load", baseUrl, name];
  const asked = useQuery({
    queryKey,
    // The list of models already says when the server can't be reached: here that's a server that doesn't tell.
    queryFn: ({ signal }): Promise<ModelEfforts> => api.modelEfforts({ baseUrl, model: name, ...keyOf(savedKey) }, signal).catch((): ModelEfforts => ({ unknown: "not-said" })),
    enabled: askable,
    retry: false,
    staleTime: 30_000,
  });
  const loading = useIsMutating({ mutationKey: loadKey }) > 0;
  const loader = useMutation({
    mutationKey: loadKey,
    mutationFn: (): Promise<ModelEfforts> =>
      api
        .modelEfforts({ baseUrl, model: name, load: true, ...keyOf(savedKey) })
        .catch((error: unknown): ModelEfforts => ({ unknown: "not-loaded", problem: errorMessage(error, "Couldn't ask the server to load the model.") })),
    // Every row that shows this model's levels has the answer.
    onSuccess: (said) => client.setQueryData(queryKey, said),
  });
  const load = () => {
    if (askable && !loading) loader.mutate();
  };

  if (!askable) return { levels: { state: "none" }, load };
  if (!asked.data) return { levels: { state: "asking" }, load };
  return { levels: levelsOf(asked.data, loading), load };
}

/**
 * The chat model's context as the agent counts with it: what its server said with the model's
 * levels, or CONTEXT_WHEN_UNSAID while it doesn't say (`said` false), as the agent does.
 */
export function useChatContext(): { tokens: number; said: boolean } {
  const address = useSetting("ai.chat.address").value ?? "";
  const model = useSetting("ai.chat.model").value ?? "";
  const { levels } = useModelEfforts(address, useSavedKey("chat"), model);
  const said = levels.state === "none" || levels.state === "asking" ? undefined : levels.context;
  return said ? { tokens: said, said: true } : { tokens: CONTEXT_WHEN_UNSAID, said: false };
}
