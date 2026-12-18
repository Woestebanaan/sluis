/**
 * A view's address in the web app (PLAN.md section 15: every view is a URL). The web app
 * and the agent's MCP endpoint both build it here, the way TanStack Router's default
 * search serializer writes it: objects as JSON, and strings that would read as JSON quoted.
 */
import type { Query, ViewSpec } from "./schemas";

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === "" ||
  value === false ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === "object" && value !== null && Object.keys(value).length === 0);

function compact<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => !isEmpty(entry))) as Partial<T>;
}

/**
 * A filter with nothing picked is no filter, so it stays out of the URL. Two falses are the
 * exceptions: `includeDrafts: false`, as the web app's views show drafts unless that turns them
 * off, and `duplicates: false`, which keeps only the items without possible duplicates.
 */
export function cleanQuery(query: Query): Query {
  const { also, ...rest } = query;
  // Exceptions with nothing named are none.
  const exceptions = also ? compact(also) : {};
  const cleaned: Query = { ...compact(rest), ...(Object.keys(exceptions).length > 0 ? { also: exceptions } : {}) };
  return { ...cleaned, ...(query.includeDrafts === false ? { includeDrafts: false } : {}), ...(query.duplicates === false ? { duplicates: false } : {}) };
}

/**
 * The search params for a view, with defaults and empty values left out so URLs stay short.
 */
export function toSearch(spec: ViewSpec): Record<string, unknown> {
  const { view: _view, query, ...rest } = spec;
  return compact({ ...rest, query: cleanQuery(query) }) as Record<string, unknown>;
}

/** Strings TanStack Router would read as JSON, so they have to be written as JSON. */
const JSON_START = /^(?:\s|["[{\d-]|fa|nu|tr)/;

function searchValue(value: unknown): string {
  if (value && typeof value === "object") return JSON.stringify(value);
  if (typeof value === "string") {
    if (!JSON_START.test(value)) return value;
    try {
      JSON.parse(value);
      return JSON.stringify(value);
    } catch {
      return value;
    }
  }
  return String(value);
}

/** "/views/graph?focus=jira%3ASHOP-1&query=…": the path that opens this view. */
export function viewPath(spec: ViewSpec): string {
  const params = Object.entries(toSearch(spec)).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(searchValue(value))}`);
  return `/views/${spec.view}${params.length > 0 ? `?${params.join("&")}` : ""}`;
}
