import { describe, expect, it } from "vitest";
import { listWords } from "./words";

describe("listWords", () => {
  it("says nothing for none, and one as it is", () => {
    expect(listWords([])).toBe("");
    expect(listWords(["a project"])).toBe("a project");
  });

  it("puts and before the last, and commas between the others", () => {
    expect(listWords(["its organization", "a project"])).toBe("its organization and a project");
    expect(listWords(["its address", "the account's email", "a project"])).toBe("its address, the account's email and a project");
  });

  it("says or when asked", () => {
    expect(listWords(["a Feature", "Story"], "or")).toBe("a Feature or Story");
    expect(listWords(["an Epic", "Feature", "Story"], "or")).toBe("an Epic, Feature or Story");
  });
});
