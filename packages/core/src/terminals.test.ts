/** Terminals' shared shapes (terminals.ts): kubectl's files as text, a context I enabled, an address, and a kind of terminal. */
import { describe, expect, it } from "vitest";
import {
  EMPTY_TERMINAL_PROFILE,
  enabledContextsSchema,
  freeProfileName,
  kubeconfigFiles,
  kubeconfigFilesSchema,
  kubeconfigText,
  makeReadyLines,
  networkAddressOf,
  networkOf,
  signInSentence,
  TERMINAL_PROFILE_TEMPLATES,
  terminalProfileSchema,
  terminalProfilesSchema,
  terminalSecretsSchema,
  withContext,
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

  it("gets its two lines of kubectl with its own names in them", () => {
    expect(makeReadyLines({ name: "minikube", cluster: "minikube", user: "minikube" })).toEqual({
      context: "sluis-minikube",
      lines: ["kubectl --context minikube apply -f sluis-namespace.yaml", "kubectl config set-context sluis-minikube --cluster=minikube --user=minikube --namespace=sluis"],
    });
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
});

describe("a kind of terminal", () => {
  const shell = { name: "Shell", image: "docker.io/library/debian:13", command: "bash" };

  it("needs a name, an image and a command, and starts with no secret and no network", () => {
    expect(terminalProfileSchema.parse(shell)).toEqual({ ...shell, setup: "", secrets: [], network: "none", addresses: [], mcp: [] });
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

  it("has sluis's MCP server when it's listed, and no server sluis doesn't pass through", () => {
    expect(terminalProfileSchema.parse({ ...shell, mcp: ["sluis"] }).mcp).toEqual(["sluis"]);
    expect(terminalProfileSchema.safeParse({ ...shell, mcp: ["github"] }).error?.issues[0]?.message).toBe("sluis passes through only these MCP servers: sluis.");
    expect(terminalProfileSchema.safeParse({ ...shell, mcp: ["sluis", "sluis"] }).success).toBe(false);
    // The harnesses' kinds have it on, and name the file their program reads it from.
    for (const name of ["Claude Code", "Qwen Code"]) {
      const kind = TERMINAL_PROFILE_TEMPLATES.find((one) => one.name === name);
      expect(kind?.mcp, name).toEqual(["sluis"]);
      expect(`${kind?.setup} ${kind?.command}`, name).toContain("/sluis/mcp.json");
    }
    expect(TERMINAL_PROFILE_TEMPLATES.find((one) => one.name === "Shell")?.mcp).toEqual([]);
  });

  it("lists addresses only as addresses, and at least one when that's its network", () => {
    expect(terminalProfileSchema.safeParse({ ...shell, network: "addresses" }).error?.issues[0]).toMatchObject({ path: ["addresses"], message: "List at least one address, or choose another network." });
    expect(terminalProfileSchema.safeParse({ ...shell, network: "addresses", addresses: ["api.example.com"] }).success).toBe(false);
    expect(networkOf(terminalProfileSchema.parse({ ...shell, network: "addresses", addresses: ["192.168.1.20:9931"] }))).toEqual({ kind: "addresses", to: [{ cidr: "192.168.1.20/32", port: 9931 }] });
    expect(networkOf(terminalProfileSchema.parse({ ...shell, network: "internet", addresses: ["192.168.1.20"] }))).toEqual({ kind: "internet" });
    expect(networkOf(terminalProfileSchema.parse(shell))).toEqual({ kind: "none" });
  });

  it("has a name no other kind has, whatever its capitals", () => {
    expect(terminalProfilesSchema.safeParse([shell, { ...shell, name: "shell" }]).error?.issues[0]?.message).toBe("Two kinds have the same name. Give each its own.");
    expect(freeProfileName("Shell", ["shell", "Shell 2"])).toBe("Shell 3");
    expect(freeProfileName("Shell", ["Claude Code"])).toBe("Shell");
  });

  it("starts from text that is itself a kind: every template, and the empty one", () => {
    for (const template of [...TERMINAL_PROFILE_TEMPLATES, EMPTY_TERMINAL_PROFILE]) expect(terminalProfileSchema.parse(template), template.name).toEqual(template);
    expect(TERMINAL_PROFILE_TEMPLATES.map((template) => template.name)).toEqual(["Shell", "Claude Code", "Qwen Code"]);
  });
});
