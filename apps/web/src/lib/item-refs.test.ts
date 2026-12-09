import { describe, expect, it } from "vitest";
import { findItemRefs } from "./item-refs";

const both = { ado: true, jiraKeys: new Set(["SHOP", "PAY"]) };
const ids = (text: string, context = both) => findItemRefs(text, context).map((ref) => [text.slice(ref.start, ref.end), ref.id]);

describe("findItemRefs", () => {
  it("finds the ids the agent writes, the way the tools show them", () => {
    expect(ids("* #375416 — Node Taint alert\n* SHOP-14 — Delivery date (and PAY-3)")).toEqual([
      ["#375416", "ado:375416"],
      ["SHOP-14", "jira:SHOP-14"],
      ["PAY-3", "jira:PAY-3"],
    ]);
    expect(ids("Note #457137 will drop off, see #12.")).toEqual([
      ["#457137", "ado:457137"],
      ["#12", "ado:12"],
    ]);
  });

  it("leaves words that only look like ids", () => {
    // Not a Jira project the app syncs.
    expect(ids("UTF-8 and ISO-8601, in COVID-19 times")).toEqual([]);
    // Inside words, web addresses and entities, or running on.
    expect(ids("abc#12 https://x.example/#123 &#123; SHOP-14a xSHOP-14 #12-3")).toEqual([]);
  });

  it("only links a tool that's connected", () => {
    expect(ids("#1207 and SHOP-14", { ado: false, jiraKeys: new Set(["SHOP"]) })).toEqual([["SHOP-14", "jira:SHOP-14"]]);
    expect(ids("#1207 and SHOP-14", { ado: true, jiraKeys: new Set() })).toEqual([["#1207", "ado:1207"]]);
  });
});
