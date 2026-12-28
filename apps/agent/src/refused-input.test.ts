import { modelQuerySchema } from "@planner/core";
import { describe, expect, it } from "vitest";
import { refusedInput } from "./refused-input";

describe("a tool call whose input was refused", () => {
  it("names the field at fault and says what to do next", () => {
    const { error } = modelQuerySchema.safeParse({ labelsMatch: "every", around: { id: "jira:jira/SHOP-14", depth: 7 } });
    const said = refusedInput("search_work_items", error);
    expect(said).toMatch(/^search_work_items didn't run, because of its input\. /);
    expect(said).toMatch(/labelsMatch: Invalid option: expected one of "any"\|"all"/);
    expect(said).toMatch(/around\.depth: /);
    expect(said).toMatch(/Fix that and call it again\. A field that doesn't apply can be left out\.$/);
  });

  it("writes a place in a list the way the model wrote it, and counts what it doesn't list", () => {
    const issues = Array.from({ length: 6 }, (_, index) => ({ message: "Too small", path: ["ops", index, "fields", "title"] }));
    const said = refusedInput("propose_changes", { issues });
    expect(said).toContain("ops[0].fields.title: Too small; ops[1].fields.title: Too small");
    expect(said).toContain(", and 2 more.");
  });

  it("leaves an error that names no field as the chat worded it", () => {
    expect(refusedInput("get_work_item", new Error("The api is away."))).toBeUndefined();
    expect(refusedInput("get_work_item", { issues: [] })).toBeUndefined();
  });
});
