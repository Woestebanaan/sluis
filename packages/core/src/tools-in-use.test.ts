/** The tools in use and the words that follow them (PLAN.md M40, part 2). */
import { describe, expect, it } from "vitest";
import { labelsHeading } from "./labels";
import { parseQueryText, QueryTextError } from "./query-text";
import { connectedTools, DEFAULT_SETTINGS } from "./settings-values";
import { linkTypesInWords, sprintHeading, tellsToolsApart, toolsInUse, toolsInWords, connectionTitleOf, whoseItem } from "./tools-in-use";
import { withArticle } from "./words";

const NOTHING = connectedTools(DEFAULT_SETTINGS);
const GITHUB = connectedTools({ ...DEFAULT_SETTINGS, "connections.github.projects": ["acme/1"] });

describe("toolsInUse", () => {
  it("is none with nothing connected and no items", () => {
    expect(toolsInUse(NOTHING, [])).toEqual([]);
  });

  it("is a tool once it's connected, before anything is read from it", () => {
    expect(toolsInUse(GITHUB, [])).toEqual(["github"]);
  });

  it("is a tool whose items are here with nothing connected, as the sample data's are", () => {
    expect(toolsInUse(NOTHING, ["azure-devops", "jira", "jira"])).toEqual(["jira", "azure-devops"]);
  });

  it("is both together, each once, in the app's order", () => {
    expect(toolsInUse(GITHUB, ["github", "azure-devops"])).toEqual(["azure-devops", "github"]);
  });
});

describe("what the app says by the tools in use", () => {
  it("tells tools apart only while more than one is in use", () => {
    expect([[], ["jira"], ["jira", "github"]].map((tools) => tellsToolsApart(tools as never))).toEqual([false, false, true]);
  });

  it("names the tools in use in a sentence, and every tool while none is", () => {
    expect(toolsInWords(["github"], "and")).toBe("GitHub");
    expect(toolsInWords(["jira", "github"], "and")).toBe("Jira and GitHub");
    expect(toolsInWords(["jira", "azure-devops", "github"], "or")).toBe("Jira, Azure DevOps or GitHub");
    expect(toolsInWords([], "or")).toBe("Jira, Azure DevOps or GitHub");
  });

  it("calls a sprint what every tool in use calls it, and a sprint where they differ", () => {
    expect(sprintHeading(["jira"])).toBe("Sprint");
    expect(sprintHeading(["azure-devops"])).toBe("Iteration");
    expect(sprintHeading(["azure-devops", "github"])).toBe("Iteration");
    expect(sprintHeading(["jira", "azure-devops"])).toBe("Sprint");
    expect(sprintHeading([])).toBe("Sprint");
    expect(withArticle("iteration")).toBe("an iteration");
    expect(withArticle("sprint")).toBe("a sprint");
  });

  it("lists the kinds of link the tools in use have, naming the few that have one or the fewer that don't", () => {
    expect(linkTypesInWords(["jira", "azure-devops", "github"])).toBe("blocks, relates, duplicates, clones (Jira only), tests (Azure DevOps only) and web links (not GitHub)");
    expect(linkTypesInWords([])).toBe(linkTypesInWords(["jira", "azure-devops", "github"]));
    expect(linkTypesInWords(["jira", "azure-devops"])).toBe("blocks, relates, duplicates, clones (Jira only), tests (Azure DevOps only) and web links");
    expect(linkTypesInWords(["github"])).toBe("blocks, relates and duplicates");
  });

  it("calls labels what every tool in use calls them, and tags where they differ", () => {
    expect(labelsHeading(["jira", "github"])).toBe("Labels");
    expect(labelsHeading(["azure-devops"])).toBe("Tags");
    expect(labelsHeading(["jira", "azure-devops"])).toBe("Tags");
  });
});

describe("a tool's name in the query line", () => {
  const wrong = (names: Parameters<typeof parseQueryText>[1]) => {
    try {
      parseQueryText("tool = trello", names);
    } catch (error) {
      if (error instanceof QueryTextError) return error.message;
    }
    return "";
  };

  it("answers a wrong name with the tools in use", () => {
    expect(wrong({ tools: ["jira", "github"] })).toBe(`"trello" isn't a tool. It's one of: jira, github.`);
  });

  it("answers with every tool while none is in use, or it isn't told", () => {
    expect(wrong({ tools: [] })).toContain('jira, "azure devops", github');
    expect(wrong({})).toContain('jira, "azure devops", github');
  });

  it("still reads a tool that isn't in use, so a line written before it went still reads", () => {
    expect(parseQueryText("tool = ado", { tools: ["jira"] }).sources).toEqual(["azure-devops"]);
  });
});

describe("whose an item is", () => {
  const item = (id: string, system: "jira" | "azure-devops" | "github", connection?: string) => ({ id, source: { system, ...(connection ? { connection } : {}) } });
  const one = [{ name: "jira", tool: "jira" as const, title: "Jira" }];
  const two = [...one, { name: "work", tool: "jira" as const, title: "Work" }, { name: "azureDevOps", tool: "azure-devops" as const, title: "Azure DevOps" }];

  it("names an item's connection only while its tool has more than one: two sites each have a SHOP-14", () => {
    expect(connectionTitleOf(one, item("jira:jira/SHOP-14", "jira"))).toBeUndefined();
    expect(connectionTitleOf(two, item("jira:work/SHOP-14", "jira"))).toBe("Work");
    expect(connectionTitleOf(two, item("jira:jira/SHOP-14", "jira"))).toBe("Jira");
    expect(connectionTitleOf(two, item("ado:azureDevOps/1207", "azure-devops"))).toBeUndefined();
    // An item of a connection that isn't read any more has no title to show.
    expect(connectionTitleOf(two, item("jira:gone/SHOP-14", "jira"))).toBeUndefined();
    // An id that says no connection goes by the one it's stored under.
    const github = [{ name: "mine", tool: "github" as const, title: "Mine" }, { name: "theirs", tool: "github" as const, title: "Theirs" }];
    expect(connectionTitleOf(github, item("gh:acme/shop#12", "github", "theirs"))).toBe("Theirs");
  });

  it("says the tool while more than one is in use, the connection while its tool has more than one, each once", () => {
    expect(whoseItem(["jira"], one, item("jira:jira/SHOP-14", "jira"))).toBe("");
    expect(whoseItem(["jira"], two, item("jira:work/SHOP-14", "jira"))).toBe("Work");
    expect(whoseItem(["jira", "azure-devops"], two, item("jira:work/SHOP-14", "jira"))).toBe("Jira · Work");
    expect(whoseItem(["jira", "azure-devops"], two, item("jira:jira/SHOP-14", "jira"))).toBe("Jira");
    expect(whoseItem(["jira", "azure-devops"], two, item("ado:azureDevOps/1207", "azure-devops"))).toBe("Azure DevOps");
  });
});
