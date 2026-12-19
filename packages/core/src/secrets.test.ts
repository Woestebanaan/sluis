import { describe, expect, it } from "vitest";
import { keyOfUse, secretDayInputSchema, secretInputSchema, secretNameOf, secretNameSchema, secretReference, secretReferenceSchema, secretsView, secretsViewSchema, useMismatch, useOfKey, type SavedSecret, type SecretUsage } from "./secrets";

describe("a secret's name", () => {
  it("is letters, digits, dots, dashes and underscores", () => {
    for (const name of ["jira.read", "azure-devops.write", "chat.key", "my_token-2", "A"]) expect(secretNameSchema.parse(` ${name} `), name).toBe(name);
    for (const name of ["", ".hidden", "-x", "with space", "a/b", "a}b", "${secret:x}", "x".repeat(65)]) expect(secretNameSchema.safeParse(name).success, name).toBe(false);
  });
});

describe("a reference to a secret", () => {
  it("is ${secret:name}, and gives the name back", () => {
    expect(secretReference("jira.read")).toBe("${secret:jira.read}");
    expect(secretNameOf("${secret:jira.read}")).toBe("jira.read");
    expect(secretReferenceSchema.parse(" ${secret:my-token} ")).toBe("${secret:my-token}");
  });

  it("is the whole value, of this one kind, and nothing that could be a token", () => {
    for (const text of ["jira.read", "$secret:jira.read", "${secret:jira.read} ", "x${secret:jira.read}", "${secret:a}${secret:b}", "${env:TOKEN}", "${secret:}", "${secret:a b}", 7, null, undefined]) {
      expect(secretNameOf(text), String(text)).toBeUndefined();
    }
    expect(secretReferenceSchema.safeParse("ghp_a-real-looking-token").success).toBe(false);
    expect(secretReferenceSchema.safeParse("${env:TOKEN}").error?.issues[0]?.message).toBe("Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file.");
  });
});

describe("what a secret is for", () => {
  it("decides the key it's sealed with: a secret for changing with the one the jobs don't have", () => {
    expect([keyOfUse("read"), keyOfUse("write")]).toEqual(["settings", "write"]);
    expect([useOfKey("settings"), useOfKey("write"), useOfKey("something else")]).toEqual(["read", "write", "read"]);
  });

  it("is said when it's saved, with a value that isn't empty", () => {
    expect(secretInputSchema.parse({ value: " abc ", use: "write" })).toEqual({ value: "abc", use: "write", expiresAt: null });
    expect(secretInputSchema.safeParse({ value: "  ", use: "read" }).error?.issues[0]?.message).toBe("A secret can't be empty.");
    expect(secretInputSchema.safeParse({ value: "abc" }).success).toBe(false);
    expect(secretInputSchema.safeParse({ value: "abc", use: "read", name: "x" }).success).toBe(false);
  });
});

describe("the day a secret runs out", () => {
  it("comes with the secret when I know it, and is none when left out or empty", () => {
    expect(secretInputSchema.parse({ value: "abc", use: "read", expiresAt: "2027-03-01" }).expiresAt).toBe("2027-03-01");
    for (const none of [undefined, "", null]) expect(secretInputSchema.parse({ value: "abc", use: "read", expiresAt: none }).expiresAt, String(none)).toBeNull();
    expect(secretInputSchema.safeParse({ value: "abc", use: "read", expiresAt: "1 March" }).error?.issues[0]?.message).toBe("Give the day it runs out as 2027-03-01, or leave it empty.");
  });

  it("can be changed on its own, to a day or to none", () => {
    expect(secretDayInputSchema.parse({ expiresAt: "2027-03-01" })).toEqual({ expiresAt: "2027-03-01" });
    expect(secretDayInputSchema.parse({ expiresAt: "" })).toEqual({ expiresAt: null });
    expect(secretDayInputSchema.parse({})).toEqual({ expiresAt: null });
    expect(secretDayInputSchema.safeParse({ expiresAt: "2027-02-30" }).success).toBe(false);
    // Only the day: a value doesn't come along here.
    expect(secretDayInputSchema.safeParse({ expiresAt: "2027-03-01", value: "abc" }).success).toBe(false);
  });
});

describe("the page's list of secrets", () => {
  const saved: SavedSecret[] = [
    { name: "spare", use: "read", savedAt: "2026-12-01T10:00:00.000Z", expiresAt: null },
    { name: "jira.read", use: "read", savedAt: "2026-12-02T10:00:00.000Z", expiresAt: "2027-03-01" },
  ];
  const usages: SecretUsage[] = [
    { name: "jira.read", id: "connections.jira.readToken", title: "Jira: read token", use: "read" },
    { name: "jira.write", id: "connections.jira.writeToken", title: "Jira: write token", use: "write" },
  ];

  it("has what settings use first, saved or not, then what's saved and not used, each with the day it runs out", () => {
    const view = secretsView(saved, usages);
    expect(view).toEqual([
      { name: "jira.read", use: "read", saved: true, savedAt: "2026-12-02T10:00:00.000Z", expiresAt: "2027-03-01", usedBy: [{ id: "connections.jira.readToken", title: "Jira: read token" }] },
      { name: "jira.write", use: "write", saved: false, savedAt: null, expiresAt: null, usedBy: [{ id: "connections.jira.writeToken", title: "Jira: write token" }] },
      { name: "spare", use: "read", saved: true, savedAt: "2026-12-01T10:00:00.000Z", expiresAt: null, usedBy: [] },
    ]);
    expect(secretsViewSchema.parse({ canSave: { read: true, write: false }, secrets: view }).secrets).toEqual(view);
  });

  it("lists a name a kind of terminal uses after the settings', saved or not, which takes either use and so is never wrong", () => {
    const kinds = [
      { name: "jira.write", id: "terminals.kinds", title: "Terminal: Claude Code" },
      { name: "claude-code.token", id: "terminals.kinds", title: "Terminal: Claude Code" },
      { name: "spare", id: "terminals.kinds", title: "Terminal: Shell" },
    ];
    const view = secretsView([...saved, { name: "jira.write", use: "read", savedAt: "2026-12-03T10:00:00.000Z", expiresAt: null }], usages.slice(0, 1), kinds);
    expect(view.map((secret) => [secret.name, secret.use, secret.saved, secret.usedBy.map((by) => by.title), secret.problem])).toEqual([
      ["jira.read", "read", true, ["Jira: read token"], undefined],
      ["jira.write", "read", true, ["Terminal: Claude Code"], undefined],
      ["claude-code.token", "read", false, ["Terminal: Claude Code"], undefined],
      ["spare", "read", true, ["Terminal: Shell"], undefined],
    ]);
    // A setting's need still counts where a kind names the same secret.
    const [writing] = secretsView([], usages.slice(1), kinds.slice(0, 1));
    expect(writing).toMatchObject({ name: "jira.write", use: "write", saved: false, usedBy: [{ id: "connections.jira.writeToken", title: "Jira: write token" }, { id: "terminals.kinds", title: "Terminal: Claude Code" }] });
  });

  it("reads a list from before a secret had a day as one without days", () => {
    const [first] = secretsViewSchema.parse({ canSave: { read: true, write: true }, secrets: [{ name: "one", use: "read", saved: true, savedAt: "2026-12-02T10:00:00.000Z", usedBy: [] }] }).secrets;
    expect(first?.expiresAt).toBeNull();
  });

  it("says when a secret isn't of the use the setting that names it needs", () => {
    const [readable] = secretsView([{ name: "one", use: "read", savedAt: "2026-12-02T10:00:00.000Z", expiresAt: null }], [{ name: "one", id: "connections.jira.writeToken", title: "Jira: write token", use: "write" }]);
    expect(readable?.problem).toBe(
      "Jira: write token needs a secret saved for changing, and one is saved for reading, which the background jobs can open. Save it again for changing, or give it another secret.",
    );
    expect(useMismatch("two", "write", { title: "Jira: read token", use: "read" })).toBe(
      "Jira: read token needs a secret saved for reading, and two is saved for changing, which only a change you make yourself can open. Save it again for reading, or give it another secret.",
    );
  });

  it("says when one name is asked to do both", () => {
    const both = secretsView([], [
      { name: "one", id: "connections.jira.readToken", title: "Jira: read token", use: "read" },
      { name: "one", id: "connections.jira.writeToken", title: "Jira: write token", use: "write" },
    ]);
    expect(both).toEqual([
      {
        name: "one",
        use: "read",
        saved: false,
        savedAt: null,
        expiresAt: null,
        usedBy: [
          { id: "connections.jira.readToken", title: "Jira: read token" },
          { id: "connections.jira.writeToken", title: "Jira: write token" },
        ],
        problem: "one is named by a setting that reads and by one that changes. A secret is for one of the two: give each its own.",
      },
    ]);
  });
});
