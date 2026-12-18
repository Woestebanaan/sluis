/**
 * Asks a model server about itself, for the settings page, before anything is saved (PLAN.md
 * milestone 24, "The model is picked from the server's list" and "The effort levels are the
 * model's own"):
 *
 * - which models it has: GET <address>/models, which OpenAI's API and the servers that speak it
 *   answer;
 * - which effort levels a model has, and its context: GET /props beside that address, which only
 *   llama.cpp's server answers (docs/notes/llama-settings.md). OpenAI's API has no such question,
 *   so of any other server the answer is that it doesn't say.
 *
 * It only reads, except that asking for a model's levels can have the server load that model,
 * when I asked for that with the page's button. What goes back to the page is names, or a
 * sentence about what went wrong: never the key, and never what the server wrote.
 */
import { contextOfProps, effortSchema, llamaPropsSchema, llamaPropsAddress, openAiModelsSchema, type ModelEfforts, type ModelList } from "@planner/core";

const TIMEOUT_MS = 5000;
/** How long a server gets to load a model I asked it to load. A big one from a cold disk takes a minute. */
const LOAD_TIMEOUT_MS = 120_000;
const MOST_EFFORTS = 12;
/** A list of models is a few kilobytes. More than this isn't one. */
const MOST_BYTES = 2 * 1024 * 1024;
const MOST_MODELS = 1000;
const LONGEST_NAME = 300;

/** The answer's text, or nothing when it's longer than a list of models would be. */
async function shortText(response: Response): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MOST_BYTES) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * The effort levels the server names for `model`, lowest first. llama.cpp's server tells what a
 * model's chat template takes, once the model is loaded: `load` has it load the model first,
 * and without it a model that isn't loaded stays that way.
 */
export async function modelEfforts(options: {
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
  load?: boolean | undefined;
  send?: typeof fetch | undefined;
  timeoutMs?: number;
}): Promise<ModelEfforts> {
  const send = options.send ?? fetch;
  const timeoutMs = options.timeoutMs ?? (options.load ? LOAD_TIMEOUT_MS : TIMEOUT_MS);
  const notSaid: ModelEfforts = { unknown: "not-said" };
  let url: URL;
  try {
    // /props is beside llama.cpp's OpenAI API, not under its /v1, and answers for the model named; `autoload` says whether it may load it for this.
    url = new URL(llamaPropsAddress(options.baseUrl, options.model, options.load === true));
  } catch {
    return notSaid;
  }
  if (url.username || url.password) return notSaid;
  const at = url.host;

  /** Loading was asked for and didn't happen: the page says why. Asked without loading, the page needs no reason. */
  const notLoaded = (problem: string): ModelEfforts => (options.load ? { unknown: "not-loaded", problem } : notSaid);
  let response: Response;
  try {
    response = await send(url, {
      headers: { accept: "application/json", ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}) },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const late = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return notLoaded(
      late
        ? `The server at ${at} didn't have the model loaded within ${Math.round(timeoutMs / 1000)} seconds. It may still be loading: ask again in a moment.`
        : `Nothing answers at ${at}. Check the address, and that the server is running.`,
    );
  }

  let json: unknown;
  try {
    const body = await shortText(response);
    json = body === undefined ? undefined : JSON.parse(body);
  } catch {
    json = undefined;
  }
  if (!response.ok) {
    // llama.cpp: 400 "model is not loaded" when it may not load it, 503 "Loading model" while it does.
    const said = errorMessageOf(json);
    if ((response.status === 400 || response.status === 503) && /not loaded|loading model/i.test(said)) {
      return options.load ? { unknown: "not-loaded", problem: `The server at ${at} hasn't loaded the model yet. Ask again in a moment.` } : { unknown: "not-loaded" };
    }
    if (response.status === 401 || response.status === 403) return notLoaded(options.apiKey ? `The server at ${at} refused the key.` : `The server at ${at} asks for a key.`);
    return notLoaded(`The server at ${at} answered ${response.status} when asked to load the model. Its own log says why.`);
  }

  const props = llamaPropsSchema.safeParse(json);
  // The model's context comes with its levels, for the page to show what the agent counts with (PLAN.md M32).
  const context = contextOfProps(json);
  const withContext = <T extends ModelEfforts>(said: T): T => (context ? { ...said, context } : said);
  const caps = props.success ? props.data.chat_template_caps : undefined;
  if (!caps) return withContext(notSaid);
  const names = (caps.reasoning_effort_levels ?? []).map((level) => level.trim()).filter((level) => effortSchema.safeParse(level).success);
  if (names.length > 0) return withContext({ efforts: [...new Set(names)].slice(0, MOST_EFFORTS) });
  // A template that takes no effort at all says so; one that only gives no names hasn't said.
  return withContext(caps.supports_reasoning_effort === false ? { efforts: [] } : notSaid);
}

/** The message in a server's error, for telling one refusal from another. It never goes to the page. */
function errorMessageOf(json: unknown): string {
  if (typeof json !== "object" || json === null || !("error" in json)) return "";
  const error = (json as { error: unknown }).error;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && "message" in error && typeof (error as { message: unknown }).message === "string") return (error as { message: string }).message;
  return "";
}

export async function listModels(options: { baseUrl: string; apiKey?: string | undefined; send?: typeof fetch | undefined; timeoutMs?: number }): Promise<ModelList> {
  const send = options.send ?? fetch;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  let url: URL;
  try {
    url = new URL(`${options.baseUrl}/models`);
  } catch {
    return { problem: "That isn't an address. Give one such as http://localhost:8080/v1." };
  }
  // The messages name the host only: an address can carry more than that.
  const at = url.host;
  if (url.username || url.password) return { problem: "Leave the name and password out of the address: the key has its own field." };

  let response: Response;
  try {
    response = await send(url, {
      headers: { accept: "application/json", ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}) },
      // The key goes to the address I gave and nowhere it points on to.
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const late = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      problem: late
        ? `The server at ${at} didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Check that it's running.`
        : `Nothing answers at ${at}. Check the address, and that the server is running.`,
    };
  }

  const drop = () => response.body?.cancel().catch(() => undefined);
  if (response.status === 401 || response.status === 403) {
    await drop();
    return { problem: options.apiKey ? `The server at ${at} refused the key.` : `The server at ${at} asks for a key.` };
  }
  if (response.status >= 300 && response.status < 400) {
    await drop();
    return { problem: `The server at ${at} sends this address on to another one. Give the address it ends at.` };
  }
  if (response.status === 404) {
    await drop();
    return { problem: `There's no list of models at ${at}${url.pathname}. An address for OpenAI's API usually ends in /v1.` };
  }
  if (!response.ok) {
    await drop();
    return { problem: `The server at ${at} answered ${response.status} when asked for its models.` };
  }

  const notAList = { problem: `The server at ${at} answered, but not with a list of models.` };
  let body: string | undefined;
  try {
    body = await shortText(response);
  } catch {
    return { problem: `The server at ${at} stopped answering halfway.` };
  }
  if (body === undefined) return notAList;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return notAList;
  }
  const parsed = openAiModelsSchema.safeParse(json);
  if (!parsed.success) return notAList;
  const names = parsed.data.data.map((model) => model.id.trim()).filter((name) => name.length > 0 && name.length <= LONGEST_NAME);
  return { models: [...new Set(names)].slice(0, MOST_MODELS) };
}
