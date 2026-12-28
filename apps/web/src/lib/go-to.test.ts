import { describe, expect, it } from "vitest";
import { pageToReach } from "./go-to";

describe("the page Go to the selected item asks for", () => {
  it("reaches the item and a page past it", () => {
    expect(pageToReach(120, 50, 50, 500)).toBe(121);
    expect(pageToReach(120, 0, 50, 500)).toBe(171);
  });

  it("is never shorter than a page, nor longer than the api allows", () => {
    expect(pageToReach(10, 50, 50, 500)).toBe(50);
    expect(pageToReach(900, 50, 50, 500)).toBe(500);
  });
});
