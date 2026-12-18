import { FIELD_QUESTION_ACTIVITY, LOOK_BACK_ACTIVITY } from "@planner/core";
import { describe, expect, it } from "vitest";
import { lookBackMessage, lookBackOf } from "./look-back";

describe("what a look back came to, kept in the conversation (PLAN.md M29)", () => {
  it("is a message of the page's own, which reads back as it was written", () => {
    const message = lookBackMessage({ proposals: [{ kind: "skill", id: "skc_1" }], stopped: true }, "learned-1");
    expect(message).toEqual({ id: "learned-1", role: "activity", parts: [{ type: "activity", activityType: LOOK_BACK_ACTIVITY, content: { proposals: [{ kind: "skill", id: "skc_1" }] } }] });
    expect(lookBackOf(message)).toEqual({ proposals: [{ kind: "skill", id: "skc_1" }] });
  });

  it("is nothing for another message, or one in a shape this app doesn't write", () => {
    expect(lookBackOf({ role: "assistant", parts: [{ type: "text", content: "Hi" }] })).toBeNull();
    expect(lookBackOf({ role: "activity", parts: [{ type: "activity", activityType: FIELD_QUESTION_ACTIVITY, content: { proposals: [] } }] })).toBeNull();
    expect(lookBackOf({ role: "activity", parts: [{ type: "activity", activityType: LOOK_BACK_ACTIVITY, content: { proposals: [{ kind: "draft", id: "dft_1" }] } }] })).toBeNull();
  });
});
