import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SearchBox } from "./search-box";

const box = (value: string, busy = false) =>
  renderToStaticMarkup(<SearchBox value={value} onChange={() => {}} placeholder="Filter by id or title" label="Filter the activity" clear="Clear the filter" busy={busy} className="max-w-md" />);

describe("a page's search box", () => {
  it("is a search field by its name, with its clear button only once something is typed", () => {
    expect(box("")).toContain('type="search"');
    expect(box("")).toContain('aria-label="Filter the activity"');
    expect(box("")).toContain('placeholder="Filter by id or title"');
    expect(box("")).not.toContain("Clear the filter");
    expect(box("shop")).toContain('aria-label="Clear the filter"');
  });

  it("spins while the answer is on its way", () => {
    expect(box("shop")).not.toContain("animate-spin");
    expect(box("shop", true)).toContain("animate-spin");
  });
});
