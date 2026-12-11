import { describe, expect, it } from "vitest";
import { boxBetween, frameOf, inDrawingOrder, markWidth, type Box } from "./screenshot-boxes";

const image = { width: 2560, height: 1600 };

describe("boxBetween", () => {
  it("is the box between two corners, whichever way it was dragged", () => {
    const box = { kind: "hide", x: 100, y: 50, width: 200, height: 80 };
    expect(boxBetween("hide", { x: 100, y: 50 }, { x: 300, y: 130 }, image)).toEqual(box);
    expect(boxBetween("hide", { x: 300, y: 130 }, { x: 100, y: 50 }, image)).toEqual(box);
  });

  it("stays inside the image", () => {
    expect(boxBetween("mark", { x: -40, y: 1500 }, { x: 60.4, y: 1900 }, image)).toEqual({ kind: "mark", x: 0, y: 1500, width: 60, height: 100 });
  });

  it("is nothing for a click or a line", () => {
    expect(boxBetween("hide", { x: 10, y: 10 }, { x: 12, y: 300 }, image)).toBeUndefined();
    expect(boxBetween("hide", { x: 10, y: 10 }, { x: 300, y: 13 }, image)).toBeUndefined();
  });
});

describe("marks", () => {
  it("are about 3 points thick on a 2× screen, and never under 2 pixels", () => {
    expect(markWidth(2560)).toBe(6);
    expect(markWidth(300)).toBe(2);
  });

  it("run inside their box", () => {
    const box: Box = { kind: "mark", x: 10, y: 20, width: 100, height: 50 };
    expect(frameOf(box, 2560)).toEqual({ kind: "mark", x: 13, y: 23, width: 94, height: 44 });
  });

  it("are drawn after every hide", () => {
    const mark: Box = { kind: "mark", x: 0, y: 0, width: 10, height: 10 };
    const hide: Box = { kind: "hide", x: 5, y: 5, width: 10, height: 10 };
    expect(inDrawingOrder([mark, hide])).toEqual([hide, mark]);
  });
});
