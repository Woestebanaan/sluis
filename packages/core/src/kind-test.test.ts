import { describe, expect, it } from "vitest";
import { kindAddressChecks, kindAddresses, kindTestIsCurrent, kindTestLines, kindTestTried, kindTries, kindTriedWords, type KindTest } from "./kind-test";

/** Qwen Code as set up on 2026-12-18: its settings name the Mac's model server, as Minikube reaches it. */
const QWEN_FILES = [{ path: "~/.qwen/settings.json", text: JSON.stringify({ security: { auth: { selectedType: "openai", baseUrl: "http://192.168.64.1:9931/v1" } }, model: { name: "qwen" } }, null, 2) }];

describe("the addresses a kind needs (PLAN.md M33, a kind tested)", () => {
  it("takes the addresses its config files name, with a scheme's port where none is given, and its list's entries, each once", () => {
    const files = [
      ...QWEN_FILES,
      { path: "~/.claude/settings.json", text: '{"env": {"ANTHROPIC_BASE_URL": "https://api.example.com", "OTHER": "http://model.example.com/v1", "AGAIN": "http://192.168.64.1:9931/v1/models"}}' },
      { path: "~/.config/x.toml", text: 'url = "http://[::1]:8080"\nother = "http://${HOST}:1"' },
    ];
    expect(kindAddresses(files, { network: "addresses", addresses: ["192.168.64.1:9931", "llm.example.com:443", "10.0.0.0/8", "203.0.113.5"] })).toEqual([
      { host: "192.168.64.1", port: 9931, from: ["~/.qwen/settings.json", "~/.claude/settings.json", "the network's list"] },
      { host: "api.example.com", port: 443, from: ["~/.claude/settings.json"] },
      { host: "model.example.com", port: 80, from: ["~/.claude/settings.json"] },
      { host: "llm.example.com", port: 443, from: ["the network's list"] },
      { host: "203.0.113.5", from: ["the network's list"] },
    ]);
    // A list that isn't the network isn't used.
    expect(kindAddresses(undefined, { network: "internet", addresses: ["192.168.64.1:9931"] })).toEqual([]);
  });

  it("says how each network treats each address, from the settings alone", () => {
    const words = (network: "none" | "internet" | "addresses", addresses: string[] = [], files = QWEN_FILES) =>
      kindAddressChecks(files, { network, addresses }).map((check) => [check.host, check.verdict, check.words]);
    expect(words("internet")).toEqual([["192.168.64.1", "blocked", "A private address, which the internet leaves out. Choose The addresses listed, and list 192.168.64.1:9931."]]);
    expect(words("none")).toEqual([["192.168.64.1", "blocked", "None lets nothing through."]]);
    expect(words("addresses", ["192.168.64.1:9931"])).toEqual([["192.168.64.1", "through", "It's in the list."]]);
    expect(words("addresses", ["192.168.64.0/24"])).toEqual([["192.168.64.1", "through", "It's in the list."]]);
    expect(words("addresses", ["192.168.64.1:443"])).toEqual([
      ["192.168.64.1", "blocked", "It's in the list for port 443 only. Add 192.168.64.1:9931."],
      ["192.168.64.1", "through", "It's in the list."],
    ]);
    expect(words("addresses", ["model.example.com:443"])[0]).toEqual(["192.168.64.1", "blocked", "It isn't in the list. Add 192.168.64.1:9931."]);

    const named = (network: "internet" | "addresses", url: string, addresses: string[] = []) => kindAddressChecks([{ path: "~/.x.json", text: `{"u": "${url}"}` }], { network, addresses })[0];
    expect(named("internet", "https://api.example.com")).toMatchObject({ verdict: "maybe", words: expect.stringContaining("Test it looks it up") });
    expect(named("internet", "http://host.minikube.internal:9931")).toMatchObject({ verdict: "blocked", words: expect.stringContaining("most likely a private address") });
    expect(named("internet", "http://llama:9931")).toMatchObject({ verdict: "blocked" });
    expect(named("internet", "https://8.8.8.8")).toMatchObject({ verdict: "through" });
    expect(named("addresses", "https://api.example.com", ["api.example.com"])).toMatchObject({ verdict: "through" });
    expect(named("addresses", "https://api.example.com", ["10.0.0.0/8"])).toMatchObject({ verdict: "maybe", words: "It isn't in the list by name: let through only if the address it has in the cluster is. Add api.example.com:443." });
    // The container itself, whatever the network.
    expect(named("internet", "http://localhost:9931/v1")).toMatchObject({ verdict: "itself", words: expect.stringContaining("host.minikube.internal") });
    expect(named("addresses", "http://127.0.0.1:9931", ["127.0.0.1:9931"])).toMatchObject({ verdict: "itself" });
  });

  it("keeps nothing back on a cluster known not to hold a terminal to its network, and gives no advice that can't be followed there", () => {
    const on = (network: "none" | "internet" | "addresses", held: boolean | undefined) => kindAddressChecks(QWEN_FILES, { network, addresses: [] }, held).map((check) => check.verdict);
    for (const network of ["none", "internet", "addresses"] as const) {
      expect(on(network, false)).toEqual(["through"]);
      expect(on(network, true)).toEqual(["blocked"]);
      expect(on(network, undefined)).toEqual(["blocked"]);
    }
    // The container itself is no matter of the network.
    expect(kindAddressChecks([{ path: "~/.x.json", text: '{"u": "http://localhost:9931"}' }], { network: "internet", addresses: [] }, false)[0]).toMatchObject({ verdict: "itself" });
  });

  it("tries each address with a port, never the container itself", () => {
    const addresses = kindAddresses([{ path: "~/.x.json", text: '{"a": "http://localhost:1", "b": "https://api.example.com"}' }], { network: "addresses", addresses: ["203.0.113.5"] });
    expect(kindTries(addresses)).toEqual([{ host: "api.example.com", port: 443 }]);
  });
});

describe("what the test container found, in words", () => {
  const addresses = kindAddresses(QWEN_FILES, { network: "addresses", addresses: ["192.168.64.1:9931", "model.example.com:443", "203.0.113.5"] });
  const test: KindTest = {
    kind: "Qwen Code",
    context: "minikube",
    server: "https://192.168.64.2:8443",
    at: "2026-12-18T21:05:00.000Z",
    network: "addresses",
    tried: kindTestTried(addresses, [
      { host: "192.168.64.1", port: 9931, result: "reached" },
      { host: "model.example.com", port: 443, found: ["192.0.2.10"], result: "silent" },
    ]),
    held: false,
  };

  it("lists every address the kind needs, with what came of it, and what a cluster that doesn't hold the network means", () => {
    expect(kindTestLines(test, { files: QWEN_FILES, network: "addresses", addresses: ["192.168.64.1:9931", "model.example.com:443", "203.0.113.5"] })).toEqual([
      "Tested Qwen Code on minikube at 2026-12-18T21:05:00.000Z.",
      "192.168.64.1:9931 (from ~/.qwen/settings.json and the network's list): reached.",
      "model.example.com:443 (from the network's list): found as 192.0.2.10, no answer within 3 seconds: the network doesn't let it through, or nothing is there.",
      "203.0.113.5 (from the network's list): not tried: no port to try. List it with one, such as :443.",
      "minikube doesn't hold a terminal to its network, so this doesn't say whether a cluster that does would let it through.",
    ]);
  });

  it("says when the kind changed since, and why a test couldn't run", () => {
    const kind = { files: QWEN_FILES, network: "internet" as const, addresses: [] };
    expect(kindTestIsCurrent(test, kind)).toBe(false);
    expect(kindTestLines(test, kind)[0]).toBe("Tested Qwen Code on minikube at 2026-12-18T21:05:00.000Z, before the kind's network or addresses changed.");
    expect(kindTestLines({ ...test, tried: [], said: "The test container didn't run: pull access denied" }, kind)).toEqual(["The test of Qwen Code on minikube couldn't run: The test container didn't run: pull access denied"]);
    expect(kindTriedWords({ host: "model.example.com", port: 443, result: "not-found" }, "none")).toBe("not found: None lets not even the cluster's name server through");
    expect(kindTriedWords({ host: "localhost", port: 1, result: "not-tried" }, "internet")).toBe("not tried: that's the container itself");
  });
});
