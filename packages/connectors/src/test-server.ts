/**
 * A pretend HTTP server for connector tests: answers by method and path, and keeps
 * every request it got, so a test can say exactly what was sent. Used only by tests.
 */
import type { FetchLike } from "./http";

interface SeenRequest {
  method: string;
  /** The path with its query, after the base URL. */
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

type Answer = { status: number; body?: unknown; headers?: Record<string, string> } | Error;
type Handler = (request: SeenRequest) => Answer;

export interface TestServer {
  fetch: FetchLike;
  requests: SeenRequest[];
  /** Requests other than GETs: the ones that change something. */
  writes(): SeenRequest[];
  on(method: string, path: string | RegExp, handler: Handler | Answer): void;
}

export function createTestServer(baseUrl: string): TestServer {
  const base = baseUrl.replace(/\/+$/, "");
  const routes: { method: string; path: string | RegExp; handler: Handler }[] = [];
  const requests: SeenRequest[] = [];

  const fetch: FetchLike = async (url, init) => {
    const path = url.startsWith(base) ? url.slice(base.length) : url;
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const request: SeenRequest = {
      method: init.method ?? "GET",
      path,
      // JSON as an object; a file's bytes or a multipart form as they were sent.
      body: typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : (init.body ?? undefined),
      headers,
    };
    requests.push(request);
    const bare = path.split("?")[0] ?? path;
    // The latest route wins, so a test can override a default.
    const route = [...routes].reverse().find((r) => r.method === request.method && (typeof r.path === "string" ? r.path === bare : r.path.test(path)));
    if (!route) return new Response(JSON.stringify({ errorMessages: [`No test route for ${request.method} ${path}`] }), { status: 404 });
    const answer = route.handler(request);
    if (answer instanceof Error) throw answer;
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status, headers: answer.headers ?? {} });
  };

  return {
    fetch,
    requests,
    writes: () => requests.filter((r) => r.method !== "GET" && !/\/(search\/jql|wiql|workitemsbatch)$/.test(r.path.split("?")[0] ?? "")),
    on(method, path, handler) {
      routes.push({ method, path, handler: typeof handler === "function" ? handler : () => handler });
    },
  };
}
