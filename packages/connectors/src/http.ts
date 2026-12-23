/**
 * The HTTP client readers use. It retries on rate limits and transient failures,
 * limits concurrency per tool, validates every response, and turns failures into
 * messages that say what to do next.
 *
 * It has no way to send PUT, PATCH or DELETE, and POST only reaches the read-only
 * search endpoints a reader lists. Write code lives in writer.ts (CLAUDE.md, hard
 * rule 2), and this keeps a classic Jira token, which can do anything its owner can,
 * from writing through a reader by accident.
 *
 * Also `once`, for what's read one time and used many: a site's address, a project's types.
 */
import { SETTINGS_CONNECTIONS, SETTINGS_MAPPING, type Source, type SOURCE_LABELS } from "@planner/core";
import type { z } from "zod";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A tool as the messages name it: "Jira", "Azure DevOps". */
export type ToolName = (typeof SOURCE_LABELS)[Source];

export interface HttpClientOptions {
  tool: ToolName;
  baseUrl: string;
  /** The full Authorization header. Never logged and never put in an error. */
  authorization: string;
  /** What the settings page calls the token, for error messages: "the read token". */
  tokenName: string;
  /** What the settings page calls where this tool is, for error messages: "the address". */
  addressName: string;
  /** POST paths that only read, such as a search. Any other POST is refused. */
  readOnlyPosts: readonly RegExp[];
  /** Headers every request carries beside the token's, such as the API's version. */
  headers?: Readonly<Record<string, string>>;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Requests in flight at once. */
  concurrency?: number;
}

export interface HttpClient {
  get<S extends z.ZodType>(path: string, schema: S): Promise<z.output<S>>;
  /** Like get, but a 404 gives null. */
  getOrNull<S extends z.ZodType>(path: string, schema: S): Promise<z.output<S> | null>;
  /**
   * Like get, for a list the tool pages with a `Link` header (GitHub): `next` is the path of the
   * page after this one, or null on the last. A link to another address is refused, so the token
   * never follows one there.
   */
  getPage<S extends z.ZodType>(path: string, schema: S): Promise<{ data: z.output<S>; next: string | null }>;
  post<S extends z.ZodType>(path: string, body: unknown, schema: S): Promise<z.output<S>>;
}

/** A request that failed, in words a person can act on. */
export class ToolRequestError extends Error {
  override readonly name = "ToolRequestError";
  constructor(
    message: string,
    readonly tool: ToolName,
    readonly path: string,
    readonly status?: number,
    /** What the tool itself said, when it said something. Already part of the message. */
    readonly toolSaid?: string,
  ) {
    super(message);
  }
}

const DEFAULTS = { concurrency: 4, maxAttempts: 5, maxWaitMs: 5 * 60_000, timeoutMs: 60_000, baseDelayMs: 1_000 };

/** Seconds or an HTTP date, in milliseconds. Undefined when absent or unreadable. */
export function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/**
 * How long GitHub asks to wait when a limit is used up: `retry-after` when it sends one (a
 * secondary limit), else until `x-ratelimit-reset`, a moment in seconds, when nothing remains of
 * the hour's requests. Undefined when the answer isn't about a limit.
 */
export function limitWait(headers: Headers, now: number): number | undefined {
  const asked = parseRetryAfter(headers.get("retry-after"), now);
  if (asked !== undefined) return asked;
  if (headers.get("x-ratelimit-remaining") !== "0") return undefined;
  const reset = Number(headers.get("x-ratelimit-reset"));
  return Number.isFinite(reset) && reset > 0 ? Math.max(0, reset * 1000 - now) + 1_000 : undefined;
}

/** The address of the next page in a `Link` header, or undefined when there is none. */
export function nextLink(value: string | null): string | undefined {
  if (!value) return undefined;
  for (const part of value.split(",")) {
    const match = /^\s*<([^>]+)>\s*;(.*)$/.exec(part);
    if (match?.[1] && /\brel\s*=\s*"?next"?/.test(match[2] ?? "")) return match[1];
  }
  return undefined;
}

/** At most `max` tasks at once. The rest wait their turn, in order. */
export function createLimiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < max) active++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      // Hand the slot straight to the next in line, so nothing can slip in between.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

/**
 * Asks `read` once for the same arguments, and gives every caller that answer. A read that
 * failed isn't kept, so the next caller asks again, and `forget` makes the next caller ask again.
 */
export function once<Args extends string[], T>(read: (...args: Args) => Promise<T>) {
  const asked = new Map<string, Promise<T>>();
  const ask = (...args: Args): Promise<T> => {
    const key = JSON.stringify(args);
    let answer = asked.get(key);
    if (!answer) {
      answer = read(...args);
      asked.set(key, answer);
      answer.catch(() => asked.delete(key));
    }
    return answer;
  };
  return Object.assign(ask, { forget: (...args: Args) => void asked.delete(JSON.stringify(args)) });
}

/** The tool's own explanation from an error body, when it sent one. */
function toolMessage(body: string): string | undefined {
  try {
    const json = JSON.parse(body) as { errorMessages?: unknown; message?: unknown; errors?: unknown };
    const parts: string[] = [];
    if (Array.isArray(json.errorMessages)) parts.push(...json.errorMessages.filter((m) => typeof m === "string"));
    if (typeof json.message === "string") parts.push(json.message);
    if (json.errors && typeof json.errors === "object") {
      parts.push(...Object.values(json.errors).filter((m): m is string => typeof m === "string"));
    }
    return parts.join(" ").slice(0, 500) || undefined;
  } catch {
    return undefined;
  }
}

/** Who a request was for, so a failure can name the right settings. */
export interface RequestParty {
  tool: ToolName;
  /** What the settings page calls the token: "the read token". */
  tokenName: string;
  /** What the settings page calls where the tool is: "the address", "the organization". */
  addressName: string;
}

/** Turns a response that isn't a success into a message a person can act on. Reads the body. */
export async function describeFailure(party: RequestParty, response: Response, path: string): Promise<ToolRequestError> {
  const { tool, tokenName, addressName } = party;
  const { status } = response;
  const said = toolMessage(await response.text().catch(() => ""));
  const suffix = said ? ` ${tool} said: ${said}` : "";
  const fail = (message: string) => new ToolRequestError(message, tool, path, status, said);

  // Azure DevOps answers a bad PAT with 203 or a redirect to its sign-in page, not 401.
  if (status === 203 || (status >= 300 && status < 400)) {
    return fail(
      `${tool} rejected ${tokenName}: it answered with a sign-in page instead of data. The token has probably expired or was copied wrong. Create a new one (README, Getting Started) and save it in ${SETTINGS_CONNECTIONS}.`,
    );
  }
  if (status === 401) {
    if (said?.toLowerCase().includes("scope")) {
      return fail(
        `${tool} refused ${path}: ${tokenName} is missing a scope this call needs. Add the scopes listed in the README (Getting Started) to a new token.${suffix}`,
      );
    }
    return fail(
      `${tool} rejected ${tokenName} at ${path}. It has probably expired or was copied wrong, or it doesn't belong with ${addressName}. Check both in ${SETTINGS_CONNECTIONS}.${suffix}`,
    );
  }
  if (status === 403) {
    return fail(
      `${tool} refused ${path}: the account behind ${tokenName} has no permission for this. Give that account access, or add the missing scope to a new token.${suffix}`,
    );
  }
  if (status === 404) {
    return fail(
      `${tool} has nothing at ${path}, or the account behind ${tokenName} can't see it. Check ${addressName} and the projects in ${SETTINGS_CONNECTIONS}, then the boards on ${SETTINGS_MAPPING}.${suffix}`,
    );
  }
  return fail(`${tool} answered ${status} at ${path}.${suffix}`);
}

/** Reads a JSON body and validates it. Error messages name field paths only, never values. */
export async function parseResponse<S extends z.ZodType>(tool: ToolName, response: Response, path: string, schema: S): Promise<z.output<S>> {
  const text = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ToolRequestError(
      `${tool} sent something that isn't JSON at ${path}. If this keeps happening, check that the base URL points at the API.`,
      tool,
      path,
      response.status,
    );
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    // Field paths only: values can hold personal data, and this ends up in logs.
    const where = parsed.error.issues
      .slice(0, 3)
      .map((issue) => issue.path.join(".") || "(the whole response)")
      .join(", ");
    throw new ToolRequestError(
      `${tool} sent a response we don't understand at ${path}, at: ${where}. Its API may have changed; record new fixtures to compare (README).`,
      tool,
      path,
      response.status,
    );
  }
  return parsed.data;
}

/** 2xx, except Azure DevOps' 203, which is a sign-in page. */
export const isSuccess = (response: Response) => response.status >= 200 && response.status < 300 && response.status !== 203;

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const { tool, tokenName, addressName } = options;
  const fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const { maxAttempts, maxWaitMs, timeoutMs } = DEFAULTS;
  const limit = createLimiter(options.concurrency ?? DEFAULTS.concurrency);
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  /** Doubles each attempt, with jitter so parallel requests don't all return together. */
  const backoff = (attempt: number) => DEFAULTS.baseDelayMs * 2 ** (attempt - 1) * (0.7 + random() * 0.6);

  async function send(method: "GET" | "POST", path: string, body: unknown): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await fetchFn(`${baseUrl}${path}`, {
          method,
          // A redirect here means a sign-in page. Following it would send the token elsewhere.
          redirect: "manual",
          headers: {
            accept: "application/json",
            ...options.headers,
            // After the tool's own, so nothing there can replace the token.
            authorization: options.authorization,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (attempt >= maxAttempts) {
          const reason = error instanceof Error ? error.message : String(error);
          throw new ToolRequestError(
            `Couldn't reach ${tool} at ${path} after ${maxAttempts} attempts (${reason}). Check the network and ${addressName}; the next sync tries again.`,
            tool,
            path,
          );
        }
        await sleep(backoff(attempt));
        continue;
      }

      // GitHub says a used-up limit with 403 as often as with 429 (docs/notes/github-api.md).
      const limited = response.status === 403 ? limitWait(response.headers, Date.now()) : undefined;
      if (response.status === 429 || response.status === 503 || limited !== undefined) {
        const asked = limited ?? limitWait(response.headers, Date.now());
        if (attempt >= maxAttempts) {
          throw new ToolRequestError(
            `${tool} kept answering ${response.status} at ${path} after ${maxAttempts} attempts. It's busy or rate limiting us; the next sync tries again.`,
            tool,
            path,
            response.status,
          );
        }
        if (asked !== undefined && asked > maxWaitMs) {
          throw new ToolRequestError(
            `${tool} asked us to wait ${Math.round(asked / 1000)} seconds at ${path}, which is too long to hold a job open. The next sync tries again.`,
            tool,
            path,
            response.status,
          );
        }
        await sleep(asked === undefined ? backoff(attempt) : asked * (1 + random() * 0.3));
        continue;
      }

      if (response.status >= 500 && attempt < maxAttempts) {
        await sleep(backoff(attempt));
        continue;
      }

      return response;
    }
  }

  const party: RequestParty = { tool, tokenName, addressName };
  const failure = (response: Response, path: string) => describeFailure(party, response, path);
  const parse = <S extends z.ZodType>(response: Response, path: string, schema: S) => parseResponse(tool, response, path, schema);

  return {
    get: (path, schema) =>
      limit(async () => {
        const response = await send("GET", path, undefined);
        if (!isSuccess(response)) throw await failure(response, path);
        return parse(response, path, schema);
      }),
    getPage: (path, schema) =>
      limit(async () => {
        const response = await send("GET", path, undefined);
        if (!isSuccess(response)) throw await failure(response, path);
        const link = nextLink(response.headers.get("link"));
        if (link !== undefined && !link.startsWith(`${baseUrl}/`)) {
          throw new ToolRequestError(`${tool} pointed the next page of ${path} at another address, so it wasn't read: ${tokenName} goes only to ${addressName}.`, tool, path, response.status);
        }
        return { data: await parse(response, path, schema), next: link === undefined ? null : link.slice(baseUrl.length) };
      }),
    getOrNull: (path, schema) =>
      limit(async () => {
        const response = await send("GET", path, undefined);
        if (response.status === 404) return null;
        if (!isSuccess(response)) throw await failure(response, path);
        return parse(response, path, schema);
      }),
    post: (path, body, schema) =>
      limit(async () => {
        const bare = path.split("?")[0] ?? path;
        if (!options.readOnlyPosts.some((allowed) => allowed.test(bare))) {
          throw new ToolRequestError(
            `Refused POST ${bare}: this client only reads. Write code belongs in writer.ts.`,
            tool,
            path,
          );
        }
        const response = await send("POST", path, body);
        if (!isSuccess(response)) throw await failure(response, path);
        return parse(response, path, schema);
      }),
  };
}

/** The value of an Authorization header for HTTP Basic. */
export function basicAuth(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
}
