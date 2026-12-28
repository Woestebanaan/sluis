import { describe, expect, it } from "vitest";
import { contrastOf, labelChanges, labelProblem, labelsDone, labelsHeading, labelsProblems, labelWarning, mergedLabels, READABLE_CONTRAST, tagChipColors, tagColorKey, tagColorsOf, tagFinds, tagMeaning } from "./labels";
import type { BoardSnapshot } from "./sync";

describe("what each tool takes as a tag or label", () => {
  it("refuses , and ; in an Azure DevOps tag, and spaces in a Jira label", () => {
    expect(labelProblem("azure-devops", "needs review")).toBeNull();
    expect(labelProblem("azure-devops", "a;b")).toMatch(/doesn't allow , or ;/);
    expect(labelProblem("azure-devops", "a,b")).toMatch(/doesn't allow , or ;/);
    expect(labelProblem("jira", "needs review")).toBe(`"needs review" can't be a label: Jira labels can't contain spaces. Try "needs-review".`);
    expect(labelProblem("jira", "needs-review")).toBeNull();
  });

  it("refuses empty tags, spaces around one, and Azure DevOps tags over 400 characters", () => {
    expect(labelProblem("jira", " ")).toBe("A label can't be empty.");
    expect(labelProblem("azure-devops", " ui")).toMatch(/starts or ends with a space/);
    expect(labelProblem("azure-devops", "x".repeat(400))).toBeNull();
    expect(labelProblem("azure-devops", "x".repeat(401))).toMatch(/at most 400 characters/);
  });

  it("warns about an Azure DevOps tag that starts with @, without refusing it", () => {
    expect(labelProblem("azure-devops", "@me")).toBeNull();
    expect(labelWarning("azure-devops", "@me")).toMatch(/queries can't find/);
    expect(labelWarning("jira", "@me")).toBeNull();
  });

  it("checks a whole list: at most 100 Azure DevOps tags, and none twice", () => {
    const many = Array.from({ length: 101 }, (_, i) => `t${i}`);
    expect(labelsProblems("azure-devops", many)).toEqual(["Azure DevOps takes at most 100 tags on one item; this has 101."]);
    expect(labelsProblems("jira", many)).toEqual([]);
    expect(labelsProblems("jira", ["ui", "ui", "a b"])).toEqual([`"a b" can't be a label: Jira labels can't contain spaces. Try "a-b".`, `"ui" is in the list twice.`]);
  });

  it("says Tags, or Labels when every item is Jira's", () => {
    expect(labelsHeading(["azure-devops"])).toBe("Tags");
    expect(labelsHeading(["jira", "azure-devops"])).toBe("Tags");
    expect(labelsHeading(["jira"])).toBe("Labels");
    expect(labelsHeading([])).toBe("Tags");
  });
});

describe("tags as people mean them", () => {
  it("are the same whatever their case, spaces, dashes or underscores", () => {
    expect(tagMeaning("Tech Debt")).toBe(tagMeaning("tech-debt"));
    expect(tagMeaning("tech_debt")).toBe("techdebt");
    expect(tagFinds("tech debt", "TECH-DE")).toBe(true);
    expect(tagFinds("payments", "pay")).toBe(true);
    expect(tagFinds("payments", "refund")).toBe(false);
  });
});

describe("a draft's tags against the item as it is now", () => {
  it("knows what a draft added and removed", () => {
    expect(labelChanges(["a", "b"], ["b", "c"])).toEqual({ added: ["c"], removed: ["a"] });
  });

  it("keeps a tag someone added since the draft, and still removes the one the draft removed", () => {
    // Drafted on [a, b]: a removed, c added. Someone added d in the tool meanwhile.
    expect(mergedLabels(["a", "b", "d"], ["a", "b"], ["b", "c"])).toEqual(["b", "d", "c"]);
    expect(labelsDone(["b", "d", "c"], ["a", "b"], ["b", "c"])).toBe(true);
    expect(labelsDone(["a", "b", "d"], ["a", "b"], ["b", "c"])).toBe(false);
  });

  it("doesn't add a tag twice or bring back one someone removed since", () => {
    // Drafted on [a, b] to add c; meanwhile someone added c and removed b.
    expect(mergedLabels(["a", "c"], ["a", "b"], ["a", "b", "c"])).toEqual(["a", "c"]);
  });

  it("takes the draft's list as it is without the item as it was", () => {
    expect(mergedLabels(["a", "d"], undefined, ["b"])).toEqual(["b"]);
    expect(labelsDone(["b"], undefined, ["b"])).toBe(true);
    expect(labelsDone(["b", "d"], undefined, ["b"])).toBe(false);
  });
});

describe("tag colors across boards", () => {
  const board = (name: string, tagColors: { tag: string; background: string; text?: string }[], project = "Phoenix"): BoardSnapshot => ({
    id: `ado:azureDevOps/${name}`,
    source: "azure-devops",
    name,
    config: { tool: "azure-devops", project, team: name, backlog: "Stories", columns: [], fields: { column: "c" }, tagColors },
  });

  it("gives a tag the color most boards give it, whatever the tag's case", () => {
    const colors = tagColorsOf([
      board("A", [{ tag: "Payments", background: "#ff0000", text: "#ffffff" }]),
      board("B", [{ tag: "payments", background: "#00ff00" }]),
      board("C", [{ tag: "payments", background: "#00FF00" }]),
    ]);
    expect(colors.get(tagColorKey("azure-devops", "Phoenix", "PAYMENTS"))).toEqual({ background: "#00ff00" });
  });

  it("lets the first board by name win a tie, keeps projects apart, and skips colors it can't draw", () => {
    const colors = tagColorsOf([
      board("Zeta", [{ tag: "ux", background: "#000000" }]),
      board("Alpha", [{ tag: "ux", background: "#ffffff", text: "#000" }, { tag: "bad", background: "red;" }]),
      board("Other", [{ tag: "ux", background: "#123456" }], "Atlas"),
    ]);
    expect(colors.get(tagColorKey("azure-devops", "Phoenix", "ux"))).toEqual({ background: "#ffffff", text: "#000" });
    expect(colors.get(tagColorKey("azure-devops", "Atlas", "ux"))).toEqual({ background: "#123456" });
    expect(colors.has(tagColorKey("azure-devops", "Phoenix", "bad"))).toBe(false);
  });
});

describe("a tag's chip, light in its board color's hue", () => {
  const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

  it("gives a pale fill with darker text of the same hue, and a deep fill with light text on a dark page", () => {
    expect(tagChipColors("#fbfd52")).toEqual({
      light: { background: "#fcfcde", text: "#737406", border: "#eeefa5" },
      dark: { background: "#4f501b", text: "#f6f7a1", border: "#86872d" },
    });
    // Navy stays blue: a pale blue fill, navy text.
    const navy = tagChipColors("#00008b")!;
    const [red, green, blue] = channels(navy.light.background);
    expect(blue).toBeGreaterThan(red!);
    expect(blue).toBeGreaterThan(green!);
    expect(contrastOf(navy.light.background, "#ffffff")).toBeLessThan(1.6);
    expect(contrastOf(navy.dark.background, "#000000")).toBeLessThan(1.6);
    // #rgb is the same color written short.
    expect(tagChipColors("#008")).toEqual(tagChipColors("#000088"));
  });

  it("keeps a darker board color a little deeper, so two tags of one hue still differ", () => {
    const [navy, sky] = [tagChipColors("#00008b")!, tagChipColors("#8080ff")!];
    expect(contrastOf(navy.light.background, "#ffffff")!).toBeGreaterThan(contrastOf(sky.light.background, "#ffffff")!);
    expect(navy.light.background).not.toBe(sky.light.background);
  });

  it("can always be read: the text reaches the contrast small text needs on its fill, in both modes", () => {
    expect(contrastOf("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastOf("#fff", "#ffffff")).toBeCloseTo(1, 5);
    for (let level = 0; level < 256; level += 5) {
      const hex = level.toString(16).padStart(2, "0");
      for (const color of [`#${hex}${hex}${hex}`, `#${hex}0000`, `#00${hex}00`, `#0000${hex}`, `#${hex}${hex}00`, `#ff${hex}00`, `#00${hex}ff`, `#${hex}00ff`]) {
        const chip = tagChipColors(color)!;
        expect(contrastOf(chip.light.text, chip.light.background), `${color} light`).toBeGreaterThanOrEqual(READABLE_CONTRAST);
        expect(contrastOf(chip.dark.text, chip.dark.background), `${color} dark`).toBeGreaterThanOrEqual(READABLE_CONTRAST);
      }
    }
  });

  it("has none for a color it can't measure, which shows as a neutral chip", () => {
    expect(tagChipColors("navy")).toBeUndefined();
    expect(contrastOf("navy", "#000000")).toBeUndefined();
  });
});

describe("a third tool's labels (PLAN.md M34)", () => {
  it("takes a GitHub label with spaces, which Jira's can't have", () => {
    expect(labelProblem("github", "good first issue")).toBeNull();
    expect(labelProblem("jira", "good first issue")).toContain("can't contain spaces");
    expect(labelProblem("github", " ")).toBe("A label can't be empty.");
  });

  it('heads them "Labels" where every tool calls them that, and "Tags" once Azure DevOps is among them', () => {
    expect(labelsHeading(["jira", "github"])).toBe("Labels");
    expect(labelsHeading(["github"])).toBe("Labels");
    expect(labelsHeading(["github", "azure-devops"])).toBe("Tags");
  });
});
