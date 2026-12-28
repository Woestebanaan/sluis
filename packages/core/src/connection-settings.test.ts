import { describe, expect, it } from "vitest";
import {
  CONNECTION_LINE_NAMES,
  connectionLineOf,
  connectionLines,
  connectionNameOf,
  connectionRefsIn,
  connectionSettingsOf,
  connectionsNamedIn,
  EARLIER_SETTING_IDS,
  hasToolsName,
  isConnectionName,
  MAPPING_LINE_NAMES,
  nameForConnection,
  mappingLines,
  mappingSettingsOf,
  OWN_CONNECTIONS,
  ownConnection,
  settingIdNow,
  SETTINGS_TO_START,
  settingsFor,
  settingsOf,
  settingsWith,
  siteSettingOf,
  siteSettingsAmong,
  staysWritten,
  toolNamed,
  toolOfSetting,
  type ConnectionRef,
} from "./connection-settings";
import { sourceSchema } from "./schemas";
import { OWN_SETTINGS, type Setting } from "./settings-list";
import { connectedOf, connectedTools, mappingOf, myIdsOf, placeOfConnection, readSettings, sameSiteTwice, sitesOf, tokenSecretOf } from "./settings-values";

const WORK: ConnectionRef = { name: "work", tool: "jira", title: "Work" };
const names = (refs: readonly ConnectionRef[]) => refs.map((ref) => `${ref.name}: ${ref.tool} (${ref.title})`);

describe("a connection's name", () => {
  it("is a tool's own, or lower-case letters, digits and hyphens, starting with a letter: no dot, which parts an id, and no capital, which an id wouldn't tell apart", () => {
    expect(["work", "work-2", "a", "client-acme", "azureDevOps", "jira", "github"].every(isConnectionName)).toBe(true);
    expect(["", "2work", "-work", "my.work", "my work", "work_1", "Work", "a".repeat(41)].some(isConnectionName)).toBe(false);
    // Not what a tool is called in an id and in its secrets' names: its tokens would be this connection's to start with.
    expect(isConnectionName("azure-devops")).toBe(false);
    expect(connectionRefsIn({ "connections.azure-devops.tool": "jira" })).toMatchObject({ written: [], toolless: [{ name: "azure-devops" }] });
  });

  it("is made for a connection I add: the tool's own while it's free, and then the tool with a number", () => {
    const there = (...taken: string[]) => taken.map((name) => ({ name }));
    expect([nameForConnection("jira", [], []), nameForConnection("azure-devops", there("jira"), []), nameForConnection("jira", there("work"), [])]).toEqual(["jira", "azureDevOps", "jira"]);
    expect([nameForConnection("azure-devops", there("azureDevOps"), []), nameForConnection("github", there("github", "github-2"), [])]).toEqual(["azure-devops-2", "github-3"]);
    expect(["azure-devops-2", "github-2", "jira-2"].every(isConnectionName)).toBe(true);
    // Not a number whose tokens a removed connection left behind: they'd go to the new one's site. A tool's own are used again.
    expect(nameForConnection("jira", there("jira"), ["jira-2.read", "jira-20.write"])).toBe("jira-3");
    expect(nameForConnection("jira", [], ["jira.read"])).toBe("jira");
  });

  it("is its tool's own for the three every sluis starts with, which need no line to say which tool they're of", () => {
    expect([toolNamed("jira"), toolNamed("azureDevOps"), toolNamed("github"), toolNamed("work"), toolNamed("azure-devops")]).toEqual(["jira", "azure-devops", "github", undefined, undefined]);
    expect(names(OWN_CONNECTIONS)).toEqual(["azureDevOps: azure-devops (Azure DevOps)", "github: github (GitHub)", "jira: jira (Jira)"]);
    expect([hasToolsName(ownConnection("github")), hasToolsName(WORK)]).toEqual([true, false]);
  });
});

describe("a connection's settings", () => {
  it("are its tool's lines under its name, titled by what it's called", () => {
    const own = connectionSettingsOf(WORK);
    expect(Object.keys(own)).toEqual(["tool", "title", "address", "email", "projects", "readToken", "writeToken", "me"].map((line) => `connections.work.${line}`));
    expect(own["connections.work.address"]?.title).toBe("Work's address");
    expect(own["connections.work.me"]?.title).toBe("This is me, in Work");
    expect(Object.keys(mappingSettingsOf(WORK))).toEqual(["storyPointsField", "sprintField", "rankField", "startDateField", "kinds", "priorities", "boards"].map((line) => `mapping.work.${line}`));
    expect(mappingSettingsOf({ name: "side", tool: "github", title: "Side" })["mapping.side.statuses"]?.title).toBe("Side: what a Status means");
    // Every tool has the lines every connection has, and its own.
    for (const tool of sourceSchema.options) {
      expect(CONNECTION_LINE_NAMES[tool], tool).toEqual(expect.arrayContaining(["tool", "title", "readToken", "writeToken", "me", "projects"]));
      expect(MAPPING_LINE_NAMES[tool].length, tool).toBeGreaterThan(0);
    }
  });

  it("name its secrets after the connection, and after the tool for one under the tool's own name, as they always were", () => {
    const start = (setting: Setting | undefined): unknown => setting?.schema.parse(undefined);
    expect(start(connectionSettingsOf(WORK)["connections.work.readToken"])).toBe("${secret:work.read}");
    expect(start(connectionSettingsOf(WORK)["connections.work.writeToken"])).toBe("${secret:work.write}");
    expect(start(SETTINGS_TO_START["connections.azureDevOps.readToken"])).toBe("${secret:azure-devops.read}");
    expect([connectionSettingsOf(WORK)["connections.work.readToken"]?.secret, connectionSettingsOf(WORK)["connections.work.writeToken"]?.secret]).toEqual(["read", "write"]);
  });

  it("say which tool it's of: a line that waits for my yes, and that only one under its tool's own name can do without", () => {
    const tool = connectionSettingsOf(WORK)["connections.work.tool"];
    expect(tool?.restricted).toBe(true);
    expect([tool?.schema.safeParse(undefined).data, tool?.schema.safeParse("jira").data, tool?.schema.safeParse("github").success]).toEqual([undefined, "jira", false]);
    const own = SETTINGS_TO_START["connections.jira.tool"];
    expect([own?.schema.safeParse(undefined).data, own?.schema.safeParse("github").success]).toEqual(["jira", false]);
    expect(own?.schema.safeParse("github").error?.issues[0]?.message).toBe('The connection jira is one of Jira: its "tool" is "jira". A connection of another tool needs another name.');
    expect([staysWritten("connections.work.tool"), staysWritten("connections.jira.tool"), staysWritten("connections.work.address")]).toEqual([true, true, false]);
  });

  it("keep the ids a tool's own had before the settings were in sections, and no others", () => {
    expect(EARLIER_SETTING_IDS["jira.address"]).toBe("connections.jira.address");
    expect(EARLIER_SETTING_IDS["azureDevOps.organization"]).toBe("connections.azureDevOps.organization");
    expect(connectionSettingsOf(WORK)["connections.work.address"]?.was).toBeUndefined();
    expect([settingIdNow("jira.email"), settingIdNow("connections.jira.email"), settingIdNow("connections.work.email"), settingIdNow("connections.work.email", settingsFor([WORK]))]).toEqual([
      "connections.jira.email",
      "connections.jira.email",
      undefined,
      "connections.work.email",
    ]);
  });

  it("come before the settings that are no connection's, each connection's own and then each one's mapping, in the settings' order", () => {
    const list = settingsFor([WORK, ownConnection("github")]);
    const ids = Object.keys(list);
    expect(ids.slice(0, 3)).toEqual(["connections.github.tool", "connections.github.title", "connections.github.projects"]);
    expect(ids.indexOf("connections.work.tool")).toBeLessThan(ids.indexOf("mapping.github.kinds"));
    expect(ids.slice(-Object.keys(OWN_SETTINGS).length)).toEqual(Object.keys(OWN_SETTINGS));
    // The same connections give the same list, whatever order they're handed in.
    expect(settingsFor([ownConnection("github"), WORK])).toBe(list);
    expect(settingsFor([{ ...WORK, title: "Other" }, ownConnection("github")])).not.toBe(list);
  });

  it("are told apart by an id: whose line it is, which line, and of which tool", () => {
    expect([connectionNameOf("connections.work.address"), connectionNameOf("mapping.work.kinds"), connectionNameOf("planning.days"), connectionNameOf("connections.work")]).toEqual(["work", "work", undefined, undefined]);
    expect([connectionLineOf("connections.work.address"), connectionLineOf("mapping.work.kinds"), connectionLineOf("ai.chat.model")]).toEqual(["address", "kinds", undefined]);
    expect([toolOfSetting("mapping.work.kinds", [WORK]), toolOfSetting("mapping.jira.kinds", [WORK]), toolOfSetting("planning.days", [WORK])]).toEqual(["jira", undefined, undefined]);
    expect([siteSettingOf(WORK), siteSettingOf(ownConnection("azure-devops")), siteSettingOf(ownConnection("github"))]).toEqual(["connections.work.address", "connections.azureDevOps.organization", undefined]);
  });
});

describe("the connections a file's lines have", () => {
  it("are each tool's own, with nothing in them, while the file has none", () => {
    expect(connectionRefsIn({})).toEqual({ refs: OWN_CONNECTIONS, written: [], toolless: [] });
    expect(connectionRefsIn({ "planning.days": "working" }).written).toEqual([]);
  });

  it("are every name with a line, of the tool its tool line says or it's named after, and no other of that tool is offered beside it", () => {
    const read = connectionRefsIn({ "connections.work.tool": "jira", "connections.work.title": " Work's Jira ", "mapping.github.kinds": {}, "connections.work.address": "https://example.atlassian.net" });
    expect(names(read.written)).toEqual(["github: github (GitHub)", "work: jira (Work's Jira)"]);
    expect(names(read.refs)).toEqual(["azureDevOps: azure-devops (Azure DevOps)", "github: github (GitHub)", "work: jira (Work's Jira)"]);
    expect(read.toolless).toEqual([]);
    // A line under an id a tool's own setting had before is that connection's.
    expect(names(connectionRefsIn({ "jira.address": "https://example.atlassian.net" }).written)).toEqual(["jira: jira (Jira)"]);
    // Without a title of its own it's called by its name, which tells it from another of its tool; so is one whose title its check wouldn't take.
    expect(connectionRefsIn({ "connections.work.tool": "jira" }).written[0]?.title).toBe("work");
    expect(connectionRefsIn({ "connections.work.tool": "jira", "connections.work.title": "x".repeat(41) }).written[0]?.title).toBe("work");
  });

  it("say a name that says no tool, a tool sluis doesn't know, and a name no connection can have: their lines are no settings", () => {
    const read = connectionRefsIn({ "connections.loose.address": "x", "connections.odd.tool": "trello", "connections.9lives.tool": "github" });
    expect(read.written).toEqual([]);
    expect(read.toolless).toEqual([
      { name: "loose", message: 'The connection loose doesn\'t say which tool it\'s of, so none of its lines are read. Give it a "tool" line in settings.jsonc, with one of "jira", "azure-devops", "github".' },
      { name: "odd", message: 'The connection odd says a tool sluis doesn\'t know, so none of its lines are read. Give it a "tool" line in settings.jsonc, with one of "jira", "azure-devops", "github".' },
      {
        name: "9lives",
        message: '"9lives" can\'t be a connection\'s name, so none of its lines are read. A connection\'s name is lower-case letters, digits and hyphens, starting with a letter, 40 at most, and no tool\'s name: work, client-acme. Give it another name in settings.jsonc.',
      },
    ]);
  });

  it("have every connection of a tool there is: two of one are both read's (M40)", () => {
    const two = connectionRefsIn({ "connections.work.tool": "jira", "connections.home.tool": "jira" });
    expect(two.written.map((ref) => `${ref.name}: ${ref.tool}`)).toEqual(["home: jira", "work: jira"]);
    expect(two.toolless).toEqual([]);
  });

  it("make the settings a change is checked by: those there are, and those of a connection the change adds", () => {
    const list = settingsWith(OWN_CONNECTIONS, { "connections.work.tool": "jira", "connections.work.address": "https://example.atlassian.net" });
    expect(list).toHaveProperty(["connections.work.address"]);
    expect(list).toHaveProperty(["connections.azureDevOps.organization"]);
    expect(settingsWith(OWN_CONNECTIONS, { "planning.days": "working" })).toBe(SETTINGS_TO_START);
    expect(settingsWith([WORK], {})["connections.work.address"]?.title).toBe("Work's address");
  });
});

describe("the settings read with their connections", () => {
  const SITE = "https://example.atlassian.net";
  const FILE = { "connections.work.tool": "jira", "connections.work.address": SITE, "connections.work.email": "me@example.com", "connections.work.projects": ["SHOP"] };

  const WORK = { name: "work", tool: "jira" } as const;

  it("has a connection under a name of my own: connected, with its secrets, its mapping and who I am", () => {
    // What sluis found in a connection is kept under that connection's name.
    const found = { "mapping.work.storyPointsField": "customfield_10016", "mapping.work.sprintField": "customfield_10020", "connections.work.me": "me@example.com" };
    const read = readSettings({ file: FILE, found });
    expect(read.problems).toEqual([]);
    expect(names(read.connections)).toContain("work: jira (work)");
    expect(connectedTools(read.values)).toEqual(["jira"]);
    expect(connectedOf(read.values)).toEqual([{ name: "work", title: "work", tool: "jira", baseUrl: SITE, email: "me@example.com", projects: ["SHOP"] }]);
    expect(tokenSecretOf(read.values, WORK, "write")).toEqual({ id: "connections.work.writeToken", name: "work.write", use: "write" });
    expect(read.from["mapping.work.sprintField"]).toBe("found");
    expect(mappingOf(read.values, WORK).jira).toMatchObject({ storyPointsField: "customfield_10016", sprintField: "customfield_10020" });
    expect(myIdsOf(read.values)).toEqual(["me@example.com"]);
    expect(sitesOf(read.values)).toEqual({ work: SITE });
    // Its lines by name, typed by its tool.
    const [work] = connectionsNamedIn(read.values).filter((ref) => ref.name === "work");
    expect(work).toEqual({ name: "work", tool: "jira", title: "work" });
    expect(connectionLines(read.values, WORK)).toMatchObject({ tool: "jira", address: SITE, projects: ["SHOP"], readToken: "${secret:work.read}" });
    expect(mappingLines(read.values, WORK).rankField).toBe("customfield_10019");
    expect(settingsOf(read.values)).toBe(read.list);
  });

  it("uses nothing of a connection written outside the app until I've said yes to its tool", () => {
    const waiting = readSettings({ file: FILE, confirmed: {} });
    expect(Object.keys(waiting.held)).toEqual(["connections.work.tool", "connections.work.address"]);
    expect(connectionsNamedIn(waiting.values).map((ref) => ref.name)).toEqual(["azureDevOps", "github"]);
    expect(connectedTools(waiting.values)).toEqual([]);
    // No token is opened for it: those are the connected ones'.
    expect(connectedOf(waiting.values)).toEqual([]);
    // It's a connection there is all the same, to show and to say yes to.
    expect(waiting.connections.map((ref) => ref.name)).toContain("work");
    const said = readSettings({ file: FILE, confirmed: { "connections.work.tool": "jira", "connections.work.address": SITE } });
    expect(said.held).toEqual({});
    expect(placeOfConnection(said.values, WORK)).toMatchObject({ baseUrl: SITE });
    // Made another tool's since: what I said yes to was a Jira connection, so nothing of it counts.
    const other = readSettings({ file: { "connections.work.tool": "github", "connections.work.projects": ["acme/1"] }, confirmed: { "connections.work.tool": "jira", "connections.work.address": SITE } });
    expect(Object.keys(other.held)).toEqual(["connections.work.tool"]);
    expect(connectedTools(other.values)).toEqual([]);
  });

  it("reads two connections of a tool side by side, each with its own lines, mapping and me (M40)", () => {
    const ELSEWHERE = "https://elsewhere.example.com";
    const ALPHA = { name: "alpha", tool: "jira" } as const;
    // "alpha" is written outside the app, and waits for my yes.
    const file = { ...FILE, "connections.alpha.tool": "jira", "connections.alpha.address": ELSEWHERE, "connections.alpha.email": "x@example.com", "connections.alpha.projects": ["X"] };
    const confirmed = { "connections.work.tool": "jira", "connections.work.address": SITE };
    const found = {
      "mapping.work.storyPointsField": "customfield_10016",
      "mapping.work.sprintField": "customfield_10020",
      "connections.work.me": "me@example.com",
      "mapping.alpha.storyPointsField": "customfield_10300",
      "mapping.alpha.sprintField": "customfield_10301",
      "connections.alpha.me": "x@example.com",
    };
    const waiting = readSettings({ file, found, confirmed });
    expect(Object.keys(waiting.held)).toEqual(["connections.alpha.tool", "connections.alpha.address"]);
    expect(waiting.inUse.map((ref) => ref.name)).not.toContain("alpha");
    // Until then work is read, and nothing of alpha: not its mapping, nor who I am there.
    expect(connectedOf(waiting.values).map((one) => one.name)).toEqual(["work"]);
    expect(tokenSecretOf(waiting.values, WORK, "read")?.name).toBe("work.read");
    expect(myIdsOf(waiting.values)).toEqual(["me@example.com"]);
    expect(waiting.problems.map((problem) => problem.kind)).toEqual(["held", "held"]);
    // My yes to both makes it read beside work: nothing is said to be unused.
    const said = readSettings({ file, found, confirmed: { ...confirmed, "connections.alpha.tool": "jira", "connections.alpha.address": ELSEWHERE } });
    expect(said.problems).toEqual([]);
    expect(connectedOf(said.values).map((one) => `${one.name} ${one.projects.join(",")}`)).toEqual(["alpha X", "work SHOP"]);
    expect(connectedTools(said.values)).toEqual(["jira"]);
    expect(tokenSecretOf(said.values, ALPHA, "read")?.name).toBe("alpha.read");
    expect(mappingOf(said.values, WORK).jira).toMatchObject({ sprintField: "customfield_10020" });
    expect(mappingOf(said.values, ALPHA).jira).toMatchObject({ sprintField: "customfield_10301" });
    expect(myIdsOf(said.values).sort()).toEqual(["me@example.com", "x@example.com"]);
    expect(sitesOf(said.values)).toEqual({ alpha: ELSEWHERE, work: SITE });
    expect(siteSettingsAmong(Object.keys(file), "jira")).toEqual(["connections.work.address", "connections.alpha.address"]);
    expect(siteSettingsAmong(Object.keys(file), "github")).toEqual([]);
  });

  it("reads one site once: a second connection to it isn't read, and says what to do (M40, choice 4)", () => {
    const file = { ...FILE, "connections.again.tool": "jira", "connections.again.address": `${SITE}/`, "connections.again.email": "me@example.com", "connections.again.projects": ["OPS"] };
    const read = readSettings({ file });
    // The first by name keeps the site.
    expect(connectedOf(read.values).map((one) => one.name)).toEqual(["again"]);
    expect(read.problems).toEqual([
      {
        kind: "invalid",
        id: "connections.work.tool",
        message: `work (work) is of the same site as again (again): ${SITE}. One site is read once, so work isn't read. Give it another site, or take it out in Settings, under Connections.`,
      },
    ]);
    expect(sameSiteTwice(read.values, read.inUse)).toMatchObject([{ name: "work", setting: "connections.work.address", refusal: "again is a connection to this site already, and one site is read once. Add the project to again instead." }]);
    // Two organizations of Azure DevOps are two sites; the same one twice is one.
    const ado = (name: string, organization: string) => ({ [`connections.${name}.tool`]: "azure-devops", [`connections.${name}.organization`]: organization, [`connections.${name}.projects`]: ["Phoenix"] });
    expect(connectedOf(readSettings({ file: { ...ado("one", "contoso"), ...ado("two", "fabrikam") } }).values).map((one) => one.name)).toEqual(["one", "two"]);
    expect(connectedOf(readSettings({ file: { ...ado("one", "contoso"), ...ado("two", "Contoso") } }).values).map((one) => one.name)).toEqual(["one"]);
    // GitHub has no site of its own to tell: two accounts' connections are both read, and an issue both hold is one item (choice 5, in the store).
    const github = (name: string) => ({ [`connections.${name}.tool`]: "github", [`connections.${name}.projects`]: ["acme/1"] });
    expect(connectedOf(readSettings({ file: { ...github("mine"), ...github("theirs") } }).values).map((one) => one.name)).toEqual(["mine", "theirs"]);
  });

  it("passes over the lines of a name that's no connection, and says so once at its first line", () => {
    const read = readSettings({ file: { "connections.loose.address": SITE, "connections.loose.email": "me@example.com", "planning.days": "working" } });
    expect(read.problems).toEqual([
      { kind: "unknown", id: "connections.loose.address", message: 'The connection loose doesn\'t say which tool it\'s of, so none of its lines are read. Give it a "tool" line in settings.jsonc, with one of "jira", "azure-devops", "github".' },
    ]);
    expect(read.values["planning.days"]).toBe("working");
    expect(Object.keys(read.list).some((id) => id.includes(".loose."))).toBe(false);
  });
});
