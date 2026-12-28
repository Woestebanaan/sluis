import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createHttpClient, limitWait, nextLink, once, parseRetryAfter, ToolRequestError, type FetchLike, type HttpClientOptions } from "./http";

const TOKEN_HEADER = "Basic c2VjcmV0LXRva2Vu";
const schema = z.object({ ok: z.boolean() });

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

/** A client whose fetch answers from a list, recording requests and waits. */
function setup(answers: (Response | Error)[], options: Partial<HttpClientOptions> = {}) {
  const requests: { url: string; init: RequestInit }[] = [];
  const waits: number[] = [];
  const fetch: FetchLike = async (url, init) => {
    requests.push({ url, init });
    const answer = answers.shift();
    if (!answer) throw new Error("Test ran out of answers");
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const client = createHttpClient({
    tool: "Jira",
    baseUrl: "https://example.atlassian.net/",
    authorization: TOKEN_HEADER,
    tokenName: "the read token",
    addressName: "the address",
    readOnlyPosts: [/\/search\/jql$/],
    fetch,
    sleep: async (ms) => {
      waits.push(ms);
    },
    random: () => 0.5,
    ...options,
  });
  return { client, requests, waits };
}

async function failure(promise: Promise<unknown>): Promise<ToolRequestError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ToolRequestError);
  return error as ToolRequestError;
}

describe("retries", () => {
  it("waits as long as Retry-After asks on 429, then succeeds", async () => {
    const { client, requests, waits } = setup([json({}, 429, { "retry-after": "7" }), json({ ok: true })]);
    await expect(client.get("/x", schema)).resolves.toEqual({ ok: true });
    expect(requests).toHaveLength(2);
    // At least what it asked for, with some jitter on top.
    expect(waits[0]).toBeGreaterThanOrEqual(7000);
    expect(waits[0]).toBeLessThan(7000 * 1.3);
  });

  it("uses Retry-After on 503 too", async () => {
    const { client, waits } = setup([json({}, 503, { "retry-after": "2" }), json({ ok: true })]);
    await client.get("/x", schema);
    expect(waits[0]).toBeGreaterThanOrEqual(2000);
  });

  it("backs off exponentially when there's no Retry-After", async () => {
    const { client, waits } = setup([json({}, 429), json({}, 503), json({}, 500), json({ ok: true })]);
    await client.get("/x", schema);
    // random() is 0.5, so the jitter factor is exactly 1.
    expect(waits).toEqual([1000, 2000, 4000]);
  });

  it("gives up after 5 attempts and says the next sync tries again", async () => {
    const { client, requests } = setup(Array.from({ length: 5 }, () => json({}, 429)));
    const error = await failure(client.get("/x", schema));
    expect(requests).toHaveLength(5);
    expect(error.status).toBe(429);
    expect(error.message).toContain("next sync tries again");
  });

  it("doesn't wait when Retry-After asks for too long", async () => {
    const { client, requests, waits } = setup([json({}, 429, { "retry-after": "3600" })]);
    const error = await failure(client.get("/x", schema));
    expect(requests).toHaveLength(1);
    expect(waits).toEqual([]);
    expect(error.message).toContain("3600 seconds");
  });

  it("retries network failures, then reports them plainly", async () => {
    const { client, requests } = setup(Array.from({ length: 5 }, () => new Error("ECONNRESET")));
    const error = await failure(client.get("/x", schema));
    expect(requests).toHaveLength(5);
    expect(error.message).toContain("ECONNRESET");
    expect(error.message).toContain("Couldn't reach Jira");
  });

  it("doesn't retry what won't change", async () => {
    for (const status of [400, 401, 403, 404]) {
      const { client, requests } = setup([json({}, status)]);
      await failure(client.get("/x", schema));
      expect(requests).toHaveLength(1);
    }
  });
});

describe("parseRetryAfter", () => {
  const now = Date.parse("2026-11-06T10:00:00Z");
  it("reads seconds and dates", () => {
    expect(parseRetryAfter("30", now)).toBe(30_000);
    expect(parseRetryAfter("Fri, 06 Nov 2026 10:00:10 GMT", now)).toBe(10_000);
  });
  it("gives undefined for what it can't read, and never a negative wait", () => {
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter("Fri, 06 Nov 2026 09:00:00 GMT", now)).toBe(0);
  });
});

describe("concurrency", () => {
  it("never has more than the limit in flight, and finishes everything", async () => {
    let active = 0;
    let peak = 0;
    const fetch: FetchLike = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return json({ ok: true });
    };
    const { client } = setup([], { fetch, concurrency: 4 });
    const results = await Promise.all(Array.from({ length: 25 }, () => client.get("/x", schema)));
    expect(results).toHaveLength(25);
    expect(peak).toBe(4);
  });

  it("frees the slot when a request fails", async () => {
    const { client } = setup([json({}, 400), json({ ok: true })], { concurrency: 1 });
    await failure(client.get("/x", schema));
    await expect(client.get("/x", schema)).resolves.toEqual({ ok: true });
  });
});

describe("it only reads", () => {
  it("has no method that could write", () => {
    const { client } = setup([]);
    expect(Object.keys(client).sort()).toEqual(["get", "getOrNull", "getPage", "post"]);
  });

  it("refuses a POST outside the read-only list without sending it", async () => {
    const { client, requests } = setup([]);
    const error = await failure(client.post("/rest/api/3/issue", { fields: {} }, schema));
    expect(error.message).toContain("Refused POST /rest/api/3/issue");
    expect(requests).toEqual([]);
  });

  it("allows a listed POST, whatever the query string", async () => {
    const { client, requests } = setup([json({ ok: true })]);
    await client.post("/rest/api/3/search/jql?x=1", { jql: "a" }, schema);
    expect(requests[0]?.init.method).toBe("POST");
    expect(JSON.parse(requests[0]?.init.body as string)).toEqual({ jql: "a" });
  });

  it("won't follow a redirect, which would send the token elsewhere", async () => {
    const { client, requests } = setup([json({ ok: true })]);
    await client.get("/x", schema);
    expect(requests[0]?.init.redirect).toBe("manual");
  });
});

describe("errors say what to do", () => {
  const cases: [string, () => Response, RegExp][] = [
    ["an expired token", () => json({ message: "Unauthorized" }, 401), /rejected the read token.*expired or was copied wrong.*Settings, under Connections/],
    ["a missing scope", () => json({ code: 401, message: "Unauthorized; scope does not match" }, 401), /missing a scope.*README/],
    ["no permission", () => json({}, 403), /no permission/],
    ["something not found", () => json({ errorMessages: ["No project could be found with key 'NOPE'."] }, 404), /No project could be found/],
    ["a wrong cloud id, which the real gateway answers with a bare 404", () => json({ status: 404, message: "No message available" }, 404), /Check the address and the projects in Settings, under Connections/],
    ["Azure DevOps' sign-in page for a bad PAT (203)", () => new Response("<html>Sign in</html>", { status: 203 }), /sign-in page.*expired/],
    ["a redirect to sign in", () => new Response(null, { status: 302, headers: { location: "https://login" } }), /sign-in page/],
    ["a JQL error", () => json({ errorMessages: ["Field 'x' does not exist."] }, 400), /answered 400.*Field 'x' does not exist/],
  ];

  it.each(cases)("%s", async (_, response, expected) => {
    const { client } = setup([response()]);
    const error = await failure(client.get("/x", schema));
    expect(error.message).toMatch(expected);
  });

  it("never puts the token in a message", async () => {
    for (const [, response] of cases) {
      const { client } = setup([response()]);
      const error = await failure(client.get("/x", schema));
      expect(error.message).not.toContain(TOKEN_HEADER);
    }
  });

  it("names the field that doesn't match, and not its value", async () => {
    const { client } = setup([json({ ok: "private customer data" })]);
    const error = await failure(client.get("/x", schema));
    expect(error.message).toContain("at: ok");
    expect(error.message).not.toContain("private customer data");
  });

  it("explains a response that isn't JSON", async () => {
    const { client } = setup([new Response("<html>")]);
    const error = await failure(client.get("/x", schema));
    expect(error.message).toContain("isn't JSON");
  });
});

describe("getOrNull", () => {
  it("gives null on 404 and still fails on other errors", async () => {
    const { client } = setup([json({}, 404), json({}, 401)]);
    await expect(client.getOrNull("/x", schema)).resolves.toBeNull();
    await failure(client.getOrNull("/x", schema));
  });
});

describe("a list paged with a Link header (GitHub, PLAN.md M34)", () => {
  const BASE = "https://example.atlassian.net";

  it("gives the next page's path, and null on the last page", async () => {
    const { client, requests } = setup([
      json({ ok: true }, 200, { link: `<${BASE}/organizations/7/items?per_page=100&after=abc>; rel="next"` }),
      json({ ok: false }, 200, { link: `<${BASE}/organizations/7/items?per_page=100&before=abc>; rel="prev"` }),
    ]);
    const first = await client.getPage("/orgs/acme/items?per_page=100", schema);
    expect(first).toEqual({ data: { ok: true }, next: "/organizations/7/items?per_page=100&after=abc" });
    const last = await client.getPage(first.next ?? "", schema);
    expect(last).toEqual({ data: { ok: false }, next: null });
    expect(requests.map((request) => request.url)).toEqual([`${BASE}/orgs/acme/items?per_page=100`, `${BASE}/organizations/7/items?per_page=100&after=abc`]);
  });

  it("refuses a next page at another address, so the token never goes there", async () => {
    const { client, requests } = setup([json({ ok: true }, 200, { link: '<https://elsewhere.example/items?after=abc>; rel="next"' })]);
    const error = await failure(client.getPage("/items", schema));
    expect(error.message).toContain("another address");
    expect(requests).toHaveLength(1);
    // A lookalike that only starts the same is another address too.
    const lookalike = setup([json({ ok: true }, 200, { link: `<${BASE}.evil.example/items>; rel="next"` })]);
    await failure(lookalike.client.getPage("/items", schema));
  });

  it("finds the next among several links, with or without quotes", () => {
    expect(nextLink('<https://a/x?page=1>; rel="prev", <https://a/x?page=3>; rel="next", <https://a/x?page=9>; rel="last"')).toBe("https://a/x?page=3");
    expect(nextLink("<https://a/x?after=c>; rel=next")).toBe("https://a/x?after=c");
    expect(nextLink('<https://a/x?page=1>; rel="prev"')).toBeUndefined();
    expect(nextLink(null)).toBeUndefined();
  });
});

describe("GitHub's limits", () => {
  const NOW = Date.parse("2026-12-19T12:00:00Z");

  it("reads how long to wait: retry-after first, else until the hour's limit resets", () => {
    expect(limitWait(new Headers({ "retry-after": "60" }), NOW)).toBe(60_000);
    // Thirty seconds to the reset, and a second so it has passed.
    expect(limitWait(new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NOW / 1000 + 30) }), NOW)).toBe(31_000);
    // Requests are left, so a 403 is about something else.
    expect(limitWait(new Headers({ "x-ratelimit-remaining": "4990", "x-ratelimit-reset": String(NOW / 1000 + 30) }), NOW)).toBeUndefined();
    expect(limitWait(new Headers(), NOW)).toBeUndefined();
  });

  it("waits out a 403 that says the limit is used up, then goes on", async () => {
    const soon = String(Math.floor(Date.now() / 1000) + 20);
    const { client, requests, waits } = setup([json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": soon }), json({ ok: true })]);
    await expect(client.get("/x", schema)).resolves.toEqual({ ok: true });
    expect(requests).toHaveLength(2);
    expect(waits[0]).toBeGreaterThan(15_000);
    expect(waits[0]).toBeLessThan(30_000);
  });

  it("gives up with why when the reset is too far off to hold a job open", async () => {
    const far = String(Math.floor(Date.now() / 1000) + 45 * 60);
    const { client, requests } = setup([json({}, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": far })]);
    const error = await failure(client.get("/x", schema));
    expect(error.message).toContain("too long to hold a job open");
    expect(requests).toHaveLength(1);
  });

  it("takes a 403 with requests left for what it is: no permission, and doesn't try again", async () => {
    const { client, requests, waits } = setup([json({ message: "Resource not accessible" }, 403, { "x-ratelimit-remaining": "4990" })]);
    const error = await failure(client.get("/x", schema));
    expect(error.message).toContain("no permission");
    expect(requests).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it("sends the headers a tool asks for with every request, and never loses the token's", async () => {
    const { client, requests } = setup([json({ ok: true })], { headers: { accept: "application/vnd.github+json", "x-github-api-version": "2026-03-10" } });
    await client.get("/x", schema);
    expect(requests[0]?.init.headers).toMatchObject({ authorization: TOKEN_HEADER, accept: "application/vnd.github+json", "x-github-api-version": "2026-03-10" });
  });
});

describe("once", () => {
  it("asks one time for the same arguments, and again for others", async () => {
    const asked: string[] = [];
    const read = once(async (project: string, type: string) => {
      asked.push(`${project}/${type}`);
      return asked.length;
    });
    expect(await Promise.all([read("Phoenix", "Bug"), read("Phoenix", "Bug"), read("Phoenix", "Task")])).toEqual([1, 1, 2]);
    expect(asked).toEqual(["Phoenix/Bug", "Phoenix/Task"]);
  });

  it("doesn't keep a read that failed, and asks again after forget", async () => {
    let calls = 0;
    const read = once(async () => {
      calls += 1;
      if (calls === 1) throw new Error("not now");
      return calls;
    });
    await expect(read()).rejects.toThrow("not now");
    expect(await read()).toBe(2);
    expect(await read()).toBe(2);
    read.forget();
    expect(await read()).toBe(3);
  });
});
