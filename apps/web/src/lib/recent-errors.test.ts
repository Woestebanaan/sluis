import { beforeEach, describe, expect, it } from "vitest";
import { forgetErrors, noteError, recentErrors } from "./recent-errors";

const at = (second: number) => new Date(Date.UTC(2026, 11, 11, 9, 0, second));

describe("recent errors", () => {
  beforeEach(forgetErrors);

  it("keeps each error's words and when, oldest first", () => {
    noteError(new Error("The board didn't load."), at(1));
    noteError("plain text", at(2));
    expect(recentErrors()).toEqual([
      { at: "2026-12-11T09:00:01.000Z", message: "The board didn't load.", times: 1 },
      { at: "2026-12-11T09:00:02.000Z", message: "plain text", times: 1 },
    ]);
  });

  it("counts the same words again in a row, with the newest time", () => {
    noteError(new Error("No answer."), at(1));
    noteError(new Error("No answer."), at(5));
    expect(recentErrors()).toEqual([{ at: "2026-12-11T09:00:05.000Z", message: "No answer.", times: 2 }]);
  });

  it("keeps the newest five, and cuts long words", () => {
    for (let n = 0; n < 7; n++) noteError(new Error(`error ${n}`), at(n));
    expect(recentErrors().map((error) => error.message)).toEqual(["error 2", "error 3", "error 4", "error 5", "error 6"]);
    noteError(new Error("x".repeat(1_000)), at(9));
    expect(recentErrors().at(-1)?.message).toHaveLength(300);
  });
});
