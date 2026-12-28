/**
 * Recording and replaying HTTP exchanges. One mechanism for three uses: connector
 * tests, CONNECTORS_MODE=fixtures, and the recorder. Replaying goes through the real
 * reader and HTTP client, so only the network is fake.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mappingSchema, type Mapping } from "./config";
import type { FetchLike } from "./http";

export interface Exchange {
  request: { method: string; path: string; body?: unknown };
  /** `link` is the one header kept: GitHub pages a list with it, and a replay needs the next page's address. */
  response: { status: number; body: unknown; link?: string };
}

export interface FixtureFile {
  /** How this file came to be. */
  note: string;
  /** Settings a reader needs to replay it. A recording carries its own: scrubbed names, and that site's field ids. */
  config?: { projects: string[]; boards?: number[]; mapping?: Mapping };
  exchanges: Exchange[];
}

const FIXTURES_DIR = new URL("../fixtures/", import.meta.url);

export function fixturePath(name: string): string {
  return fileURLToPath(new URL(name, FIXTURES_DIR));
}

/** A recording's mapping goes through the schema again, so one made before a setting existed gets that setting's default. */
export function loadFixtureFile(name: string): FixtureFile {
  const file = JSON.parse(readFileSync(fixturePath(name), "utf8")) as FixtureFile;
  if (file.config?.mapping) file.config.mapping = mappingSchema.parse(file.config.mapping);
  return file;
}

/**
 * What identifies a request. Page sizes and field lists are left out, and the moving
 * parts of a date filter are blanked, so a replay matches however it's configured
 * and whatever the time is.
 */
export function requestKey(method: string, path: string, body: unknown): string {
  const [bare = "", query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  params.delete("fields");
  params.delete("$top");
  // GitHub's "changed since a day" (github/reader.ts): the day moves with the clock.
  const q = params.get("q");
  if (q !== null) params.set("q", q.replace(/updated:>=\d{4}-\d{2}-\d{2}/g, "updated:>=<day>"));
  const search = params.toString();

  const shape: Record<string, unknown> = {};
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    if (typeof b.jql === "string") shape.jql = b.jql.replace(/"-\d+m"/g, '"-Nm"');
    if (typeof b.nextPageToken === "string") shape.nextPageToken = b.nextPageToken;
    if (typeof b.query === "string") shape.query = b.query.replace(/\[System\.ChangedDate\] > '[^']*'/g, "[System.ChangedDate] > '<since>'");
    if (Array.isArray(b.ids)) shape.ids = [...b.ids].sort((x, y) => Number(x) - Number(y));
  }
  return `${method} ${bare}${search ? `?${search}` : ""} ${JSON.stringify(shape)}`;
}

/**
 * A fetch that answers from exchanges. Anything else gets a 404 naming the request,
 * so a missing fixture shows up in the error instead of hanging or being retried.
 */
export function createReplayFetch(exchanges: readonly Exchange[], baseUrl: string): FetchLike & { calls: string[] } {
  const base = baseUrl.replace(/\/+$/, "");
  const answers = new Map(exchanges.map((e) => [requestKey(e.request.method, e.request.path, e.request.body), e.response]));
  const calls: string[] = [];

  const replay = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method ?? "GET";
    const path = url.startsWith(base) ? url.slice(base.length) : url;
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const key = requestKey(method, path, body);
    calls.push(key);
    const answer = answers.get(key);
    if (!answer) {
      return new Response(JSON.stringify({ errorMessages: [`No fixture for ${key}`] }), { status: 404 });
    }
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status, ...(answer.link ? { headers: { link: answer.link } } : {}) });
  };
  return Object.assign(replay, { calls });
}

/** Wraps a fetch and logs what passes through. Headers are never logged, so no token can end up here. */
export function createRecordingFetch(inner: FetchLike, baseUrl: string, log: Exchange[]): FetchLike {
  const base = baseUrl.replace(/\/+$/, "");
  return async (url, init) => {
    const response = await inner(url, init);
    const text = await response.clone().text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON, such as a sign-in page. Keep it as text; the scrubber handles strings.
    }
    log.push({
      request: {
        method: init.method ?? "GET",
        path: url.startsWith(base) ? url.slice(base.length) : url,
        ...(typeof init.body === "string" ? { body: JSON.parse(init.body) as unknown } : {}),
      },
      response: { status: response.status, body, ...(response.headers.get("link") ? { link: response.headers.get("link") as string } : {}) },
    });
    return response;
  };
}
