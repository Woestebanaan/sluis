import { describe, expect, it } from "vitest";
import { listenForOpen } from "./shell-open";

const open = (target: EventTarget, detail: unknown) => target.dispatchEvent(new CustomEvent("sluis:open", { detail }));

describe("a click on a notification, as the shell hands it to the page", () => {
  it("goes to the item, the drafts or a terminal, and leaves the page where it is for the app itself", () => {
    const target = new EventTarget();
    const went: unknown[] = [];
    listenForOpen(target as unknown as Window, (where) => went.push(where));
    open(target, { to: "item", id: "jira:jira/SHOP-14" });
    open(target, { to: "drafts" });
    open(target, { to: "app" });
    open(target, { to: "terminal", id: "ab12cd34ef" });
    expect(went).toEqual([{ to: "item", id: "jira:jira/SHOP-14" }, { to: "drafts" }, { to: "terminal", id: "ab12cd34ef" }]);
  });

  it("goes nowhere for what isn't one of those, and stops listening when asked", () => {
    const target = new EventTarget();
    const went: unknown[] = [];
    const stop = listenForOpen(target as unknown as Window, (where) => went.push(where));
    for (const detail of [undefined, "ado:azureDevOps/7", { to: "item" }, { to: "settings" }, { to: "item", id: "ado:azureDevOps/7", url: "https://example.com" }, { to: "terminal", id: "../settings" }]) open(target, detail);
    expect(went).toEqual([]);
    stop();
    open(target, { to: "drafts" });
    expect(went).toEqual([]);
  });
});
