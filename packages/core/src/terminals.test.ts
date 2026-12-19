/** Terminals' shared shapes (terminals.ts): kubectl's files as text, a context I enabled, an address, and a kind of terminal. */
import { describe, expect, it } from "vitest";
import {
  kindOfTemplate,
  kindsOfToday,
  aboutTokens,
  CONFIG_FILE_TEMPLATES,
  configFilePathProblem,
  fillFileSecrets,
  configFilesOverwritten,
  QWEN_CODE_MODEL_STEP,
  defaultMcpTools,
  EMPTY_TERMINAL_PROFILE,
  enabledContextsSchema,
  freeProfileName,
  kubeconfigFiles,
  kubeconfigFilesSchema,
  kubeconfigText,
  limitScale,
  limitScaleWords,
  makeReadyCommands,
  mayBeOnLocalNetwork,
  networkChoosable,
  isSluisServer,
  mcpInUse,
  mcpServersOn,
  mcpToolNamesOn,
  mcpToolsOf,
  mcpToolsOn,
  networkAddressOf,
  networkEntriesOf,
  networkEntryProblem,
  networkNameOf,
  networkNames,
  namesReach,
  networkOf,
  reachesNothing,
  secretsInFiles,
  secretWrittenOut,
  secretsOfKinds,
  signInSentence,
  TERMINAL_PROFILE_TEMPLATES,
  terminalMcpSchema,
  terminalProfileSchema,
  terminalProfilesSchema,
  terminalSecretsSchema,
  withContext,
  withMcpTools,
} from "./terminals";

describe("kubectl's files, as the setting writes them", () => {
  it("are written as the variable KUBECONFIG is, with a colon, and a semicolon on Windows", () => {
    expect(kubeconfigFiles("~/.kube/config:~/.kube/homelab.yaml", ":")).toEqual(["~/.kube/config", "~/.kube/homelab.yaml"]);
    expect(kubeconfigFiles("C:\\Users\\me\\.kube\\config;D:\\k\\homelab.yaml", ";")).toEqual(["C:\\Users\\me\\.kube\\config", "D:\\k\\homelab.yaml"]);
    expect(kubeconfigText(["~/.kube/config", "~/.kube/homelab.yaml"], ":")).toBe("~/.kube/config:~/.kube/homelab.yaml");
  });

  it("pass over an empty name, as kubectl does, and need one file at least", () => {
    expect(kubeconfigFiles(" ~/.kube/config : :", ":")).toEqual(["~/.kube/config"]);
    expect(kubeconfigFilesSchema.safeParse([]).error?.issues[0]?.message).toBe("Name at least one file, such as ~/.kube/config.");
  });
});

describe("a context I enabled", () => {
  const minikube = { name: "minikube", server: "https://192.168.64.2:8443" };

  it("is its name and its address, once", () => {
    expect(enabledContextsSchema.parse([minikube])).toEqual([minikube]);
    expect(enabledContextsSchema.safeParse([minikube, { ...minikube, server: "https://elsewhere.example.com" }]).error?.issues[0]?.message).toBe("A context is listed twice. Keep one line for each name.");
    expect(enabledContextsSchema.safeParse([{ name: "minikube" }]).success).toBe(false);
  });

  it("is switched on at the address it has now, and off by its name", () => {
    const moved = { name: "minikube", server: "https://192.168.64.9:8443" };
    expect(withContext([minikube], moved, true)).toEqual([moved]);
    expect(withContext([minikube, { name: "homelab", server: "https://k8s.example.com" }], minikube, false)).toEqual([{ name: "homelab", server: "https://k8s.example.com" }]);
  });

  it("says how it signs in, and never with what", () => {
    expect(signInSentence(["token", "certificate"])).toBe("Signs in with a token and a client certificate.");
    expect(signInSentence(["program"])).toBe("Signs in with a program.");
    expect(signInSentence([])).toBe("Has no sign-in in kubectl's file.");
  });

  it("may be on the local network at a private address or a name, never on this machine or the internet", () => {
    for (const server of ["https://192.168.64.2:8443", "https://10.0.0.5:6443", "https://172.20.1.1", "https://169.254.1.2:443", "https://[fe80::1]:6443", "https://[fd00::5]", "https://k8s.home.arpa:6443", "https://minikube.local:8443"]) {
      expect(mayBeOnLocalNetwork(server), server).toBe(true);
    }
    for (const server of ["https://127.0.0.1:52345", "https://localhost:6443", "https://kubernetes.localhost", "https://[::1]:6443", "https://0.0.0.0:6443", "https://172.32.0.1", "https://203.0.113.7:6443", "https://[2001:db8::1]", "not an address"]) {
      expect(mayBeOnLocalNetwork(server), server).toBe(false);
    }
  });

  const yaml = "apiVersion: v1\nkind: Namespace\nmetadata:\n  name: sluis\n";

  it("gets its two commands of kubectl with its own names in them, the YAML inside the first", () => {
    expect(makeReadyCommands({ name: "minikube", cluster: "minikube", user: "minikube", namespace: "default" }, yaml, "posix")).toEqual({
      context: "sluis-minikube",
      commands: [`kubectl --context minikube apply -f - <<'EOF'\n${yaml}EOF`, "kubectl config set-context sluis-minikube --cluster=minikube --user=minikube --namespace=sluis"],
    });
  });

  it("writes the first as PowerShell's here-string on Windows", () => {
    expect(makeReadyCommands({ name: "minikube", cluster: "minikube", user: "minikube", namespace: "default" }, yaml, "powershell").commands[0]).toBe(`@'\n${yaml}'@ | kubectl --context minikube apply -f -`);
  });

  it("gets only the first when it points at sluis's namespace already, and is the one to switch on", () => {
    expect(makeReadyCommands({ name: "sluis-minikube", cluster: "minikube", user: "minikube", namespace: "sluis" }, yaml.trimEnd(), "posix")).toEqual({
      context: "sluis-minikube",
      commands: [`kubectl --context sluis-minikube apply -f - <<'EOF'\n${yaml}EOF`],
    });
  });

  it("quotes a name the shell would take apart", () => {
    const row = { name: "arn:aws:eks:eu-west-1:1234:cluster/shop", cluster: "shop's cluster", user: "me@shop", namespace: "default" };
    expect(makeReadyCommands(row, yaml, "posix").commands[1]).toBe(`kubectl config set-context sluis-arn:aws:eks:eu-west-1:1234:cluster/shop --cluster='shop'\\''s cluster' --user='me@shop' --namespace=sluis`);
    expect(makeReadyCommands(row, yaml, "powershell").commands[1]).toBe(`kubectl config set-context sluis-arn:aws:eks:eu-west-1:1234:cluster/shop --cluster='shop''s cluster' --user='me@shop' --namespace=sluis`);
  });
});

describe("an address a terminal may reach", () => {
  it("is an address, a range, and either with a port", () => {
    expect(networkAddressOf("192.168.1.20")).toEqual({ cidr: "192.168.1.20/32" });
    expect(networkAddressOf(" 192.168.1.20:9931 ")).toEqual({ cidr: "192.168.1.20/32", port: 9931 });
    expect(networkAddressOf("203.0.113.0/24")).toEqual({ cidr: "203.0.113.0/24" });
    expect(networkAddressOf("203.0.113.0/24:443")).toEqual({ cidr: "203.0.113.0/24", port: 443 });
  });

  it("is never a name, and never out of range", () => {
    for (const text of ["api.example.com", "api.example.com:443", "256.1.1.1", "10.0.0.0/33", "10.0.0.1:0", "10.0.0.1:70000", "::1", ""]) expect(networkAddressOf(text), text).toBeUndefined();
  });

  it("is a name with a dot in it as well, and a port, looked up when the terminal starts", () => {
    expect(networkNameOf("Model.Example.com")).toEqual({ name: "model.example.com" });
    expect(networkNameOf(" model.example.com:443 ")).toEqual({ name: "model.example.com", port: 443 });
    expect(networkNameOf("registry.npmjs.org.")).toEqual({ name: "registry.npmjs.org" });
    expect(networkNameOf("xn--bcher-kva.example")).toEqual({ name: "xn--bcher-kva.example" });
    // An address is never read as a name, and a word without a dot, a wildcard or a bad port is no name.
    for (const text of ["192.0.2.10", "192.0.2.10:443", "localhost", "*.example.com", "model.example.com:0", "model.example.com:70000", "-a.example.com", "a_b.example.com", "example.123", "https://model.example.com", ""]) expect(networkNameOf(text), text).toBeUndefined();
    expect(networkNameOf(`${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.com`)).toBeUndefined();
  });

  it("says what's wrong with an entry that's neither, and reads a list as it's typed", () => {
    expect(networkEntryProblem("192.0.2.0/24")).toBeUndefined();
    expect(networkEntryProblem("model.example.com:443")).toBeUndefined();
    expect(networkEntryProblem("*.example.com")).toBe("*.example.com: a name with * in it can't be looked up. List each name.");
    expect(networkEntryProblem("https://model.example.com")).toBe("https://model.example.com is no address or name. Give an address as 192.0.2.10, a range as 192.0.2.0/24 or a name as model.example.com, and a port after a colon: model.example.com:443.");
    expect(networkEntriesOf(" model.example.com:443,192.0.2.0/24  10.0.0.1 ,")).toEqual(["model.example.com:443", "192.0.2.0/24", "10.0.0.1"]);
  });
});

describe("a kind of terminal", () => {
  const shell = { name: "Shell", image: "docker.io/library/debian:13", command: "bash" };

  it("needs a name, an image and a command, and starts with no secret and no network", () => {
    expect(terminalProfileSchema.parse(shell)).toEqual({ ...shell, setup: "", secrets: [], network: "addresses", addresses: [] });
    expect(terminalProfileSchema.safeParse({ ...shell, image: "debian 13" }).error?.issues[0]?.message).toBe("An image's name has no spaces: docker.io/library/debian:13.");
    expect(terminalProfileSchema.safeParse({ ...shell, command: " " }).success).toBe(false);
  });

  it("names a secret as it's saved and as its program looks for it, and never holds a value", () => {
    const secrets = [{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code" }];
    expect(terminalProfileSchema.parse({ ...shell, secrets }).secrets).toEqual(secrets);
    expect(terminalSecretsSchema.safeParse([{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code", value: "sk-ant-oat01" }]).success).toBe(false);
    expect(terminalSecretsSchema.safeParse([...secrets, { as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "other" }]).error?.issues[0]?.message).toBe("Two secrets have the same name in the container. Give each its own.");
    for (const as of ["SLUIS_KEEP", "sluis_setup", "TERM", "PATH", "1ST", "WITH-DASH", "WITH SPACE"]) expect(terminalSecretsSchema.safeParse([{ as, secret: "claude-code" }]).success, as).toBe(false);
  });

  it("has no MCP servers, which are ticked at each start, and the harnesses' kinds name the file their program reads them from", () => {
    // A kind's MCP servers, as this branch saved them until 2026-12-14, aren't read: a kind is strict.
    expect(terminalProfileSchema.safeParse({ ...shell, mcp: {} }).success).toBe(false);
    for (const name of ["Claude Code", "Qwen Code"]) {
      const kind = TERMINAL_PROFILE_TEMPLATES.find((one) => one.name === name);
      expect(kind && "mcp" in kind, name).toBe(false);
      expect(`${kind?.setup} ${kind?.command}`, name).toContain("/sluis/mcp.json");
    }
  });

  it("a start's MCP servers: sluis's and the ones I added, each with the tools listed", () => {
    expect(terminalMcpSchema.parse({ sluis: ["search_work_items"] })).toEqual({ sluis: ["search_work_items"] });
    // A server I added, by its name, with its tools as it names them.
    expect(terminalMcpSchema.parse({ playwright: ["browser_navigate"], "my-search": ["web.search"] })).toEqual({ playwright: ["browser_navigate"], "my-search": ["web.search"] });
    expect(terminalMcpSchema.safeParse({ "a server": ["search"] }).error?.issues[0]).toMatchObject({ path: ["a server"], message: expect.stringContaining("isn't a server's name") });
    expect(terminalMcpSchema.safeParse({ playwright: ["browser navigate"] }).success).toBe(false);
    expect(terminalMcpSchema.safeParse(Object.fromEntries(Array.from({ length: 17 }, (_, at) => [`s${at}`, ["t"]]))).error?.issues[0]?.message).toBe("A terminal takes at most 16 MCP servers.");
    expect(terminalMcpSchema.safeParse({ sluis: [] }).error?.issues[0]?.message).toBe("List at least one tool, or leave the server out to switch it off.");
    expect(terminalMcpSchema.safeParse({ sluis: ["get_work_item", "get_work_item"] }).error?.issues[0]?.message).toBe("A tool is listed twice. Leave one out.");
    expect(terminalMcpSchema.safeParse({ sluis: ["Get Work Item"] }).success).toBe(false);
    expect(isSluisServer("sluis")).toBe(true);
    expect(isSluisServer("playwright")).toBe(false);
    expect(terminalMcpSchema.safeParse(["sluis"]).success).toBe(false);
    // Ticking the server on in New terminal gives every tool but show_view.
    expect(defaultMcpTools("sluis")).toEqual(mcpToolsOf("sluis").map((tool) => tool.name).filter((tool) => tool !== "show_view"));
  });

  it("knows which servers and tools are on: a tool the server doesn't have does nothing, and none switches it off", () => {
    expect(mcpServersOn({})).toEqual([]);
    expect(mcpServersOn({ sluis: ["get_work_item"] })).toEqual(["sluis"]);
    // A name the server doesn't have (any more) is kept in the kind and is no tool.
    expect(mcpServersOn({ sluis: ["gone_tool"] })).toEqual([]);
    expect(mcpToolsOn({ sluis: ["list_tags", "gone_tool", "get_work_item"] }, "sluis").map((tool) => tool.name)).toEqual(["get_work_item", "list_tags"]);
    expect(mcpInUse({ sluis: ["list_tags", "gone_tool", "get_work_item"] })).toEqual({ sluis: ["get_work_item", "list_tags"] });
    expect(mcpInUse({ sluis: ["gone_tool"] })).toEqual({});
    expect(withMcpTools({ sluis: ["list_tags"] }, "sluis", ["get_work_item"])).toEqual({ sluis: ["get_work_item"] });
    expect(withMcpTools({ sluis: ["list_tags"] }, "sluis", [])).toEqual({});
    // A server I added: its tools as they're listed, which the api holds to its last look; sluis's own first.
    expect(mcpServersOn({ playwright: ["browser_navigate"], sluis: ["list_tags"] })).toEqual(["sluis", "playwright"]);
    expect(mcpToolNamesOn({ playwright: ["browser_navigate"] }, "playwright")).toEqual(["browser_navigate"]);
    expect(mcpToolNamesOn({ sluis: ["gone_tool", "list_tags"] }, "sluis")).toEqual(["list_tags"]);
    expect(mcpInUse({ playwright: ["browser_navigate"], sluis: ["gone_tool"] })).toEqual({ playwright: ["browser_navigate"] });
    expect(withMcpTools({ sluis: ["list_tags"] }, "playwright", ["browser_click"])).toEqual({ sluis: ["list_tags"], playwright: ["browser_click"] });
    // Each tool once, in groups, sized; show_view alone is off to start with.
    const names = mcpToolsOf("sluis").map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(defaultMcpTools("sluis")).toEqual(names.filter((name) => name !== "show_view"));
    expect(aboutTokens(4782)).toBe(1350);
    expect(aboutTokens(10)).toBe(50);
  });

  it("lists addresses and names, or none to reach nothing at all, and a name reaches the addresses it had at the start", () => {
    // An empty list isn't the same for the cluster as a list of names alone: those are looked up, so its name server is let through.
    expect(networkOf(terminalProfileSchema.parse({ ...shell, network: "addresses" }))).toEqual({ kind: "none" });
    expect(networkOf(terminalProfileSchema.parse({ ...shell, network: "addresses", addresses: ["model.example.com"] }))).toEqual({ kind: "addresses", to: [] });
    expect([{ addresses: [] }, { addresses: ["192.0.2.1"] }, { network: "internet" }].map((one) => reachesNothing(terminalProfileSchema.parse({ ...shell, ...one })))).toEqual([true, false, false]);
    expect(terminalProfileSchema.safeParse({ ...shell, network: "addresses", addresses: ["*.example.com"] }).error?.issues[0]?.message).toBe("*.example.com: a name with * in it can't be looked up. List each name.");
    const named = terminalProfileSchema.parse({ ...shell, network: "addresses", addresses: ["model.example.com:443", "192.0.2.0/24", "Model.example.com", "other.example.org"] });
    expect(networkNames(named)).toEqual(["model.example.com", "other.example.org"]);
    expect(networkNames({ network: "internet", addresses: ["model.example.com"] })).toEqual([]);
    // At the start only its addresses; then each address its container found for a name, with the name's port, and nothing for one it didn't find.
    expect(networkOf(named)).toEqual({ kind: "addresses", to: [{ cidr: "192.0.2.0/24" }] });
    expect(namesReach(named, new Map([["model.example.com", ["192.0.2.10", "192.0.2.11"]], ["other.example.org", []]]))).toEqual([{ cidr: "192.0.2.10/32", port: 443 }, { cidr: "192.0.2.11/32", port: 443 }, { cidr: "192.0.2.10/32" }, { cidr: "192.0.2.11/32" }]);
    expect(namesReach(named, new Map([["model.example.com", ["192.0.2.0/24", "not an address"]]]))).toEqual([]);
    expect(namesReach({ network: "internet", addresses: ["model.example.com"] }, new Map([["model.example.com", ["192.0.2.10"]]]))).toEqual([]);
    expect(networkOf(terminalProfileSchema.parse({ ...shell, network: "addresses", addresses: ["192.168.1.20:9931"] }))).toEqual({ kind: "addresses", to: [{ cidr: "192.168.1.20/32", port: 9931 }] });
    expect(networkOf(terminalProfileSchema.parse({ ...shell, network: "internet", addresses: ["192.168.1.20"] }))).toEqual({ kind: "internet" });
    expect(networkOf(terminalProfileSchema.parse(shell))).toEqual({ kind: "none" });
  });

  it("has a name no other kind has, whatever its capitals", () => {
    expect(terminalProfilesSchema.safeParse([shell, { ...shell, name: "shell" }]).error?.issues[0]?.message).toBe("Two pods have the same name. Give each its own.");
    expect(freeProfileName("Shell", ["shell", "Shell 2"])).toBe("Shell 3");
    expect(freeProfileName("Shell", ["Claude Code"])).toBe("Shell");
  });

  it("starts from text that is itself a kind: every template, and the empty one", () => {
    for (const template of [...TERMINAL_PROFILE_TEMPLATES, EMPTY_TERMINAL_PROFILE]) expect(terminalProfileSchema.parse(template), template.name).toEqual(template);
    expect(TERMINAL_PROFILE_TEMPLATES.map((template) => template.name)).toEqual(["Shell", "Claude Code", "Qwen Code"]);
  });

  it("starts with no longest run, and names a harness's secret as the connections' are, what it's for and what it is", () => {
    for (const template of TERMINAL_PROFILE_TEMPLATES) expect(template.longestRunHours, template.name).toBeUndefined();
    expect(TERMINAL_PROFILE_TEMPLATES.flatMap((template) => template.secrets)).toEqual([
      { as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code.token" },
      { as: "OPENAI_API_KEY", secret: "chat.key" },
    ]);
  });

  it("reads a kind whose network was None as one that lists nothing, without the list it may still have had", () => {
    const before = [{ ...shell, network: "none", addresses: ["${variable:sluis.chatServer}", "192.0.2.1"] }, { ...shell, name: "Second", network: "none" }, { ...shell, name: "Third", network: "internet", addresses: ["192.0.2.1"] }];
    expect(kindsOfToday(before)).toEqual([{ ...shell, network: "addresses", addresses: [] }, { ...shell, name: "Second", network: "addresses", addresses: [] }, before[2]]);
    // What isn't a list of kinds is the check's to refuse.
    for (const odd of [undefined, "none", { network: "none" }, [null, "none", 1]]) expect(kindsOfToday(odd)).toEqual(odd);
  });

  it("adds Qwen Code's kind as this sluis needs it: only the model's server, or the internet where no cluster holds a network, and a secret only for a model with a key", () => {
    const [shellOne, , qwen] = TERMINAL_PROFILE_TEMPLATES;
    const local = kindOfTemplate(qwen!, { chatKey: undefined, unheld: false });
    // The server and the model in its environment, where I see them, and not in its file too (2026-12-19).
    expect(local.env).toEqual({ OPENAI_BASE_URL: "${variable:sluis.chatAddress}", OPENAI_MODEL: "${variable:sluis.chatModel}" });
    expect(local.files?.[0]?.text).not.toMatch(/OPENAI_BASE_URL|OPENAI_MODEL/);
    // Added to another pod by itself, the file has them: without an address the key would go to another server.
    expect(CONFIG_FILE_TEMPLATES.at(-1)?.file.text).toMatch(/"OPENAI_BASE_URL": "\$\{variable:sluis\.chatAddress\}"/);
    expect(local).toMatchObject({ secrets: [], network: "addresses", addresses: ["${variable:sluis.chatServer}"] });
    expect(kindOfTemplate(qwen!, { chatKey: "chat.key", unheld: false })).toEqual(qwen);
    // The chat model's key under the name its setting gives it.
    expect(kindOfTemplate(qwen!, { chatKey: "my-server.key", unheld: false }).secrets).toEqual([{ as: "OPENAI_API_KEY", secret: "my-server.key" }]);
    const unheld = kindOfTemplate(qwen!, { chatKey: undefined, unheld: true });
    expect(unheld).toMatchObject({ secrets: [], network: "internet", addresses: [] });
    for (const kind of [local, unheld]) expect(terminalProfileSchema.parse(kind)).toEqual(kind);
    expect(kindOfTemplate(shellOne!, { chatKey: "chat.key", unheld: true })).toBe(shellOne);
  });

  it("writes its program's own config files, each at a path sluis may write, and a .json one as strict JSON", () => {
    const settings = { path: "~/.claude/settings.json", text: '{ "theme": "dark" }' };
    expect(terminalProfileSchema.parse({ ...shell, files: [settings] }).files).toEqual([settings]);
    // A kind saved before config files has none, and keeps no empty list.
    expect(terminalProfileSchema.parse(shell)).not.toHaveProperty("files");
    expect(configFilePathProblem("~/.qwen/settings.json")).toBeUndefined();
    expect(configFilePathProblem("/etc/app/config.toml")).toBeUndefined();
    expect(configFilePathProblem(".claude/settings.json")).toContain("from the container's home");
    expect(configFilePathProblem("~/")).toContain("ends in the file's name");
    expect(configFilePathProblem("~/../etc/passwd")).toContain("no . or .. folder");
    expect(configFilePathProblem("/sluis/task.md")).toBe("/sluis is sluis's own in the container: a config file goes elsewhere, such as in the home folder.");
    expect(configFilePathProblem("/workspace/shop/.env")).toContain("/workspace is sluis's own");
    expect(configFilePathProblem("~/a\nb")).toBe("A config file's path is one line.");
    // Strict JSON, as Claude Code's settings file is: no comment, no comma after the last entry.
    const broken = terminalProfileSchema.safeParse({ ...shell, files: [{ path: "~/.claude/settings.json", text: '{ "theme": "dark", }' }] }).error?.issues[0];
    expect(broken?.path).toEqual(["files", 0, "text"]);
    expect(broken?.message).toMatch(/^~\/\.claude\/settings\.json isn't strict JSON: .+\. Strict JSON has no comments and no comma after the last entry\.$/);
    // Another kind of file is text as it is.
    expect(terminalProfileSchema.safeParse({ ...shell, files: [{ path: "~/.config/app.toml", text: "a = 1 # a comment" }] }).success).toBe(true);
    expect(terminalProfileSchema.safeParse({ ...shell, files: [settings, { ...settings, text: "{}" }] }).error?.issues[0]?.message).toBe("Two config files have the same path. Keep one of them.");
    expect(terminalProfileSchema.safeParse({ ...shell, files: Array.from({ length: 9 }, (_, at) => ({ path: `~/f${at}`, text: "" })) }).error?.issues[0]?.message).toBe("That's more config files than a pod writes: keep at most 8.");
  });

  it("has the harnesses' settings files with telemetry off, and Qwen Code's MCP servers from its system settings", () => {
    const claude = TERMINAL_PROFILE_TEMPLATES.find((one) => one.name === "Claude Code");
    const qwen = TERMINAL_PROFILE_TEMPLATES.find((one) => one.name === "Qwen Code");
    expect(JSON.parse(claude?.files?.[0]?.text ?? "")).toMatchObject({ env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1" } });
    expect(claude?.files?.[0]?.path).toBe("~/.claude/settings.json");
    const qwenSettings = JSON.parse(qwen?.files?.[0]?.text ?? "") as Record<string, unknown>;
    // Yolo, and no server or model: those are in the pod's environment, which counts before this file.
    expect(qwenSettings).toEqual({
      privacy: { usageStatisticsEnabled: false },
      telemetry: { enabled: false },
      security: { auth: { selectedType: "openai" } },
      // What a server without keys takes: a secret in the environment counts before it.
      env: { OPENAI_API_KEY: "none" },
      model: { generationConfig: { contextWindowSize: "${variable:sluis.chatContext}" } },
      tools: { approvalMode: "yolo" },
    });
    expect(qwen?.files?.[0]?.path).toBe("~/.qwen/settings.json");
    // The Qwen team's image, with Qwen Code in it: nothing to install, and no copy over its own file.
    expect(qwen?.image).toBe("ghcr.io/qwenlm/qwen-code:0.30.6");
    expect(qwen?.setup).toBe(QWEN_CODE_MODEL_STEP);
    expect(configFilesOverwritten(qwen ?? { setup: "", command: "" })).toEqual([]);
    expect(qwen?.command).toBe('QWEN_CODE_SYSTEM_SETTINGS_PATH=/sluis/mcp.json qwen -i "Read /sluis/task.md and start on it"');
    expect(CONFIG_FILE_TEMPLATES.map((template) => [template.label, template.file.path])).toEqual([
      ["Claude Code's settings", "~/.claude/settings.json"],
      ["Qwen Code's settings", "~/.qwen/settings.json"],
    ]);
  });

  it("says which config files its setup or command writes over, since the program then finds what the setup left there", () => {
    const files = [{ path: "~/.qwen/settings.json", text: "{}" }, { path: "/etc/app.conf", text: "" }];
    const over = (setup: string, command = "qwen") => configFilesOverwritten({ setup, command, files });
    // A Qwen Code pod as it was added until 2026-12-18.
    expect(over("npm install -g @qwen-code/qwen-code && mkdir -p ~/.qwen && cp /sluis/mcp.json ~/.qwen/settings.json")).toEqual(["~/.qwen/settings.json"]);
    expect(over('cp /sluis/mcp.json "$HOME/.qwen/settings.json"')).toEqual(["~/.qwen/settings.json"]);
    expect(over("mv /tmp/s.json ${HOME}/.qwen/settings.json; echo done")).toEqual(["~/.qwen/settings.json"]);
    expect(over("echo '{}' > /root/.qwen/settings.json")).toEqual(["~/.qwen/settings.json"]);
    expect(over("printf 'a = 1' | tee /etc/app.conf")).toEqual(["/etc/app.conf"]);
    expect(over("", "echo x >/etc/app.conf && bash")).toEqual(["/etc/app.conf"]);
    // Reading one, adding to one, or copying it elsewhere, is no write over it.
    expect(over("cat ~/.qwen/settings.json && cp ~/.qwen/settings.json /tmp/x")).toEqual([]);
    expect(over("echo 'b = 2' >> /etc/app.conf; printf x | tee -a ~/.qwen/settings.json")).toEqual([]);
    expect(over("cp /tmp/a ~/.qwen/settings.json.bak")).toEqual([]);
    expect(over("npm install -g @qwen-code/qwen-code")).toEqual([]);
    expect(configFilesOverwritten({ setup: "", command: "bash" })).toEqual([]);
  });

  it("fills in the secrets a config file names, as JSON writes them in a JSON file, and leaves the kind's own as it is", () => {
    const files = [
      { path: "~/.qwen/settings.json", text: '{ "env": { "OPENAI_API_KEY": "${secret:chat.key}" }, "auth": "Bearer ${secret:chat.key}" }' },
      { path: "/etc/app.conf", text: "key = ${secret:other}\nagain = ${secret:chat.key}\nnone = ${secret:gone}" },
    ];
    expect(secretsInFiles(files)).toEqual([
      { secret: "chat.key", paths: ["~/.qwen/settings.json", "/etc/app.conf"] },
      { secret: "other", paths: ["/etc/app.conf"] },
      { secret: "gone", paths: ["/etc/app.conf"] },
    ]);
    const value = 'made"up\\key$&';
    const [json, conf] = fillFileSecrets(files, new Map([["chat.key", value], ["other", "two"]]));
    expect(JSON.parse(json!.text)).toEqual({ env: { OPENAI_API_KEY: value }, auth: `Bearer ${value}` });
    expect(conf).toEqual({ path: "/etc/app.conf", text: `key = two\nagain = ${value}\nnone = \${secret:gone}` });
    expect(files[0]?.text).toContain("${secret:chat.key}");
    expect([secretsInFiles(undefined), fillFileSecrets(undefined, new Map())]).toEqual([[], []]);
  });

  it("finds a saved secret's value in a config file, which would be plain text in settings.jsonc", () => {
    const kinds = [{ name: "Shell" }, { name: "Qwen Code", files: [{ path: "~/.qwen/settings.json", text: '{ "security": { "auth": { "apiKey": "sk-made-up-key-1234" } } }' }] }];
    expect(secretWrittenOut(kinds, ["other-value-123", "sk-made-up-key-1234"])).toMatch(/^~\/\.qwen\/settings\.json in Qwen Code holds the value of a saved secret, .* Write \$\{secret:name\} there instead/);
    expect(secretWrittenOut(kinds, ["other-value-123"])).toBeUndefined();
    // A short value is in many a file by chance, and no key.
    expect(secretWrittenOut([{ name: "Qwen Code", files: [{ path: "~/a.json", text: '{ "on": true }' }] }], ["true"])).toBeUndefined();
    // A text in its environment is plain text there as well.
    const said = secretWrittenOut([{ name: "Shell", env: { MODE: "fast", KEY: "Bearer sk-made-up-key-1234" } }], ["sk-made-up-key-1234"]);
    expect(said).toMatch(/^KEY in Shell's environment holds the value of a saved secret/);
    expect(said).not.toContain("sk-made-up");
  });

  it("has texts in its environment beside its secrets, each name once and none of the container's own", () => {
    const kind = { name: "Shell", image: "docker.io/library/debian:13", command: "bash" };
    const problem = (change: object) => terminalProfileSchema.safeParse({ ...kind, ...change }).error?.issues[0]?.message;
    const env = { OPENAI_BASE_URL: "${variable:sluis.chatAddress}", EMPTY: "" };
    expect(terminalProfileSchema.parse({ ...kind, env }).env).toEqual(env);
    expect(terminalProfileSchema.parse(kind)).not.toHaveProperty("env");
    expect(problem({ env: { SLUIS_KEEP: "1" } })).toBe("That name is taken by the container itself. Choose another.");
    expect(problem({ env: { "a-b": "1" } })).toContain("letters, digits and underscores");
    expect(problem({ env: { KEY: "${secret:chat.key}" } })).toContain('A secret goes under "secrets" instead');
    expect(problem({ env: { KEY: "x" }, secrets: [{ as: "KEY", secret: "chat.key" }] })).toBe("KEY is in its environment twice, as a secret and as a text. Take one of them out.");
    expect(problem({ env: Object.fromEntries(Array.from({ length: 65 }, (_, at) => [`N${at}`, ""])) })).toContain("at most 64 texts");
  });

  it("says which secrets the kinds use, each kind's once, for Settings › Secrets", () => {
    const claude = { ...shell, name: "Claude Code", secrets: [{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code.token" }, { as: "ANTHROPIC_API_KEY", secret: "claude-code.token" }] };
    const both = { ...shell, name: "Both", secrets: [{ as: "TOKEN", secret: "claude-code.token" }, { as: "JIRA_TOKEN", secret: "jira.read" }] };
    const named = { ...shell, name: "Named", secrets: [{ as: "KEY", secret: "chat.key" }], files: [{ path: "/etc/app.conf", text: "${secret:chat.key} ${secret:other}" }] };
    expect(secretsOfKinds([terminalProfileSchema.parse(named)]).map((one) => one.name)).toEqual(["chat.key", "other"]);
    expect(secretsOfKinds([terminalProfileSchema.parse(shell), terminalProfileSchema.parse(claude), terminalProfileSchema.parse(both)])).toEqual([
      { name: "claude-code.token", id: "terminals.pods", title: "Terminal: Claude Code" },
      { name: "claude-code.token", id: "terminals.pods", title: "Terminal: Both" },
      { name: "jira.read", id: "terminals.pods", title: "Terminal: Both" },
    ]);
  });
});

describe("which network a start may choose on a cluster (PLAN.md M31, Does the cluster hold the network?)", () => {
  it("takes any where the cluster holds it or isn't known not to", () => {
    for (const kind of ["addresses", "internet"] as const) {
      expect(networkChoosable(kind, { held: true }), kind).toBe(true);
      expect(networkChoosable(kind, {}), kind).toBe(true);
      expect(networkChoosable(kind, undefined), kind).toBe(true);
    }
  });

  it("takes only the internet where the cluster is known not to hold it", () => {
    expect(networkChoosable("internet", { held: false })).toBe(true);
    expect(networkChoosable("addresses", { held: false })).toBe(false);
  });
});

describe("the scale of a pod's memory and processors", () => {
  const row = (name: string, limits?: { memoryGb?: number; processors?: number }, more: { enabled?: boolean; moved?: boolean } = {}) => ({ name, enabled: true, moved: false, ...more, ...(limits ? { limits } : {}) });

  it("ends at the most any cluster I switched on allows, in halves up to 8 and whole numbers above", () => {
    const rows = [row("minikube", { memoryGb: 5.7, processors: 2 }), row("homelab", { memoryGb: 24, processors: 16 }), row("off", { memoryGb: 512 }, { enabled: false }), row("moved", { memoryGb: 512 }, { moved: true })];
    expect(limitScale(rows, "memoryGb")).toEqual({ most: 24, step: 1, of: "homelab" });
    expect(limitScale(rows, "processors")).toEqual({ most: 16, step: 1, of: "homelab" });
    expect(limitScale(rows.slice(0, 1), "memoryGb")).toEqual({ most: 5.5, step: 0.5, of: "minikube" });
    expect(limitScale([row("tiny", { memoryGb: 0.2 })], "memoryGb").most).toBe(0.5);
  });

  it("ends at what Make it ready gives, or a common machine's processors, when no cluster says", () => {
    expect(limitScale([row("homelab")], "memoryGb")).toEqual({ most: 24, step: 1 });
    expect(limitScale([row("homelab", { memoryGb: 24 })], "processors")).toEqual({ most: 8, step: 0.5 });
    expect(limitScale([], "memoryGb").of).toBeUndefined();
  });

  it("says whose limit it is, when a pod asks for more, and when nobody said", () => {
    const scale = { most: 24, step: 1, of: "homelab" };
    expect(limitScaleWords(scale, undefined, " GB")).toEqual({ text: "homelab allows up to 24 GB.", over: false });
    expect(limitScaleWords(scale, 24, " GB").over).toBe(false);
    expect(limitScaleWords(scale, 32, " GB")).toEqual({ text: "homelab allows a terminal 24 GB at most.", over: true });
    expect(limitScaleWords({ most: 8, step: 0.5 }, 12, "")).toEqual({ text: "No cluster says how much it allows, so the slider ends at 8. Type a higher number if yours has more.", over: false });
  });
});
