import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePageQueue } from "./page-queue";

/** The queue's `load`, as a view gets it, with `send` answering when the test says and the frames run by hand. */
function queue() {
  const sent: { pages: string[]; answer: () => void; fail: () => void }[] = [];
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  let load: (pages: string[]) => void = () => {};
  const send = (pages: string[]) => new Promise<void>((answer, fail) => sent.push({ pages, answer, fail: () => fail(new Error("No answer.")) }));
  function View() {
    load = usePageQueue<string>(send);
    return null;
  }
  renderToStaticMarkup(<View />);
  const frame = () => frames.splice(0).forEach((run) => run());
  /** Lets what waits on an answer go on. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { load: (pages: string[]) => load(pages), sent, frame, settled };
}

afterEach(() => vi.unstubAllGlobals());

describe("pages asked for while a view scrolls", () => {
  it("go out together once a frame, each once while its answer is on its way", () => {
    const { load, sent, frame } = queue();
    load(["a", "b"]);
    load(["b", "c"]);
    expect(sent).toEqual([]);
    frame();
    expect(sent.map((one) => one.pages)).toEqual([["a", "b", "c"]]);
    load(["a", "d"]);
    frame();
    expect(sent.map((one) => one.pages)).toEqual([["a", "b", "c"], ["d"]]);
    // A frame with nothing new asks nothing.
    load(["a"]);
    frame();
    expect(sent).toHaveLength(2);
  });

  it("can be asked for again once their answer came, or didn't", async () => {
    const { load, sent, frame, settled } = queue();
    load(["a"]);
    frame();
    sent[0]?.answer();
    await settled();
    load(["a"]);
    frame();
    expect(sent.map((one) => one.pages)).toEqual([["a"], ["a"]]);
    sent[1]?.fail();
    await settled();
    load(["a"]);
    frame();
    expect(sent).toHaveLength(3);
  });
});
