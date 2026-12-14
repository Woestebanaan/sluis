/**
 * kubectl's files, read by hand (kubeconfig.ts): the merge of several, what a context's row
 * says, a context's sign-in for the client, and which contexts sluis can't use. The files are
 * made up here; the certificate is a throwaway one, its public part only.
 */
import { describe, expect, it } from "vitest";
import { describeContexts, KubeconfigError, readKubeconfig, sensitiveFiles, signInOf } from "./kubeconfig";

const CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIICDTCCAbQCCQCOq8lODTIloTAKBggqhkjOPQQDAjAVMRMwEQYDVQQDDApzbHVp
cyB0ZXN0MB4XDTI2MTIxMzE3NDEzMFoXDTM2MTIxMDE3NDEzMFowFTETMBEGA1UE
AwwKc2x1aXMgdGVzdDCCAUswggEDBgcqhkjOPQIBMIH3AgEBMCwGByqGSM49AQEC
IQD/////AAAAAQAAAAAAAAAAAAAAAP///////////////zBbBCD/////AAAAAQAA
AAAAAAAAAAAAAP///////////////AQgWsY12Ko6k+ez671VdpiGvGUdBrDMU7D2
O848PifSYEsDFQDEnTYIhucEk2pmeOETnSa3gZ9+kARBBGsX0fLhLEJH+Lzm5WOk
QPJ3A32BLeszoPShOUXYmMKWT+NC4v4af5uO5+tKfA+eFivOM1drMV7Oy7ZAaDe/
UfUCIQD/////AAAAAP//////////vOb6racXnoTzucrC/GMlUQIBAQNCAAQ+9F7x
HDvP/I+4fcsPng6+PVuD7d3rGx3ZRvtHdlC21Q1CQYxUCi9U3h8kSTTXMKQYaMd/
ZhpXFMTKDJPYw2i6MAoGCCqGSM49BAMCA0cAMEQCIEsby0dq5k4a/MS5jDlNqRQp
QBjE6GPvrGdTmqnSsbVQAiBaomt6QGA6S5bKF1C/zlrEx2R/t7ttYFSFhV1wuDmG
IQ==
-----END CERTIFICATE-----
`;
const CERTIFICATE_RUNS_OUT = "2036-12-10T17:41:30.000Z";

const base64 = (text: string) => Buffer.from(text).toString("base64");
/** A token of the shape a service account's has, which says when it runs out. Signed by nothing. */
const tokenUntil = (seconds: number) => [base64('{"alg":"none"}'), Buffer.from(JSON.stringify({ exp: seconds })).toString("base64url"), "nothing"].join(".");
const TOKEN = tokenUntil(1_800_000_000);

const HOME = "/home/me";
const LOCAL = `
apiVersion: v1
kind: Config
current-context: minikube
clusters:
  - name: minikube
    cluster:
      server: https://192.168.64.2:8443
      certificate-authority: /home/me/.minikube/ca.crt
  - name: shared
    cluster:
      server: https://first.example.com
contexts:
  - name: minikube
    context: { cluster: minikube, user: minikube, namespace: default }
  - name: shared
    context: { cluster: shared, user: minikube }
users:
  - name: minikube
    user:
      client-certificate: profiles/client.crt
      client-key: profiles/client.key
`;
const HOMELAB = `
clusters:
  - name: homelab
    cluster:
      server: https://k8s.example.com:6443/
      certificate-authority-data: ${base64("the authority")}
      tls-server-name: kubernetes.default
  - name: shared
    cluster:
      server: https://second.example.com
contexts:
  - name: homelab
    context: { cluster: homelab, user: sluis, namespace: sluis }
  - name: shared
    context: { cluster: shared, user: sluis }
users:
  - name: sluis
    user:
      token: ${TOKEN}
      client-certificate-data: ${base64(CERTIFICATE)}
      client-key-data: ${base64("the key")}
`;

const disk = (files: Record<string, string>) => ({
  home: HOME,
  read: async (path: string) => {
    const content = files[path];
    if (content === undefined) throw Object.assign(new Error("no such file"), { code: "ENOENT" });
    return Buffer.from(content);
  },
});
const TWO = disk({
  "/home/me/.kube/config": LOCAL,
  "/home/me/.kube/homelab.yaml": HOMELAB,
  "/home/me/.kube/profiles/client.crt": CERTIFICATE,
  "/home/me/.kube/profiles/client.key": "the local key",
  "/home/me/.minikube/ca.crt": "the local authority",
});
const SETTING = ["~/.kube/config", "~/.kube/homelab.yaml"];

describe("kubectl's files", () => {
  it("reads the setting's files in order, and the first to name something wins, as with kubectl", async () => {
    const config = await readKubeconfig(SETTING, TWO);
    expect(config.files).toEqual([{ path: "~/.kube/config" }, { path: "~/.kube/homelab.yaml" }]);
    expect([...config.contexts.keys()]).toEqual(["minikube", "shared", "homelab"]);
    expect(config.clusters.get("shared")?.server).toBe("https://first.example.com");
    expect(config.contexts.get("shared")?.user).toBe("minikube");
    expect(config.contexts.get("homelab")?.file).toBe("~/.kube/homelab.yaml");
  });

  it("says which file isn't there and uses the others", async () => {
    const config = await readKubeconfig(["~/.kube/gone.yaml", ...SETTING], TWO);
    expect(config.files[0]).toEqual({ path: "~/.kube/gone.yaml", problem: "This file isn't there." });
    expect(config.contexts.size).toBe(3);
  });

  it("says a file isn't kubectl's without repeating a line of it", async () => {
    const config = await readKubeconfig(["~/a", "~/b"], disk({ "/home/me/a": `users: [{ token: ${TOKEN}`, "/home/me/b": "clusters: yes" }));
    expect(config.files.map((file) => file.problem)).toEqual(Array(2).fill("This isn't a file kubectl would read: it isn't YAML with clusters, users and contexts."));
    expect(JSON.stringify(config.files)).not.toContain(TOKEN);
  });

  it("takes an empty file as one with nothing in it", async () => {
    const config = await readKubeconfig(["~/empty"], disk({ "/home/me/empty": "" }));
    expect(config).toMatchObject({ files: [{ path: "~/empty" }] });
    expect(config.contexts.size).toBe(0);
  });
});

describe("a context's row", () => {
  it("says where a context is and how it signs in, with the days its token and certificate run out", async () => {
    const rows = await describeContexts(await readKubeconfig(SETTING, TWO), TWO);
    expect(rows.find((row) => row.name === "homelab")).toEqual({
      name: "homelab",
      cluster: "homelab",
      user: "sluis",
      server: "https://k8s.example.com:6443/",
      namespace: "sluis",
      file: "~/.kube/homelab.yaml",
      signIn: ["token", "certificate"],
      tokenRunsOut: new Date(1_800_000_000_000).toISOString(),
      certificateRunsOut: CERTIFICATE_RUNS_OUT,
    });
    expect(rows.find((row) => row.name === "minikube")).toMatchObject({ namespace: "default", signIn: ["certificate"], certificateRunsOut: CERTIFICATE_RUNS_OUT, file: "~/.kube/config" });
  });

  it("never holds a sign-in", async () => {
    const rows = JSON.stringify(await describeContexts(await readKubeconfig(SETTING, TWO), TWO));
    for (const secret of [TOKEN, base64("the key"), "the key", base64(CERTIFICATE), "the local key"]) expect(rows).not.toContain(secret);
  });

  it("uses the namespace default for a context that names none", async () => {
    const rows = await describeContexts(await readKubeconfig(SETTING, TWO), TWO);
    expect(rows.find((row) => row.name === "shared")?.namespace).toBe("default");
  });

  const one = async (cluster: string, user: string) => {
    const files = disk({ "/home/me/k": `clusters: [{ name: c, cluster: ${cluster} }]\nusers: [{ name: u, user: ${user} }]\ncontexts: [{ name: x, context: { cluster: c, user: u } }]` });
    const config = await readKubeconfig(["~/k"], files);
    return { config, files, row: (await describeContexts(config, files))[0] };
  };

  it.each([
    ["a sign-in program", "{ server: 'https://k8s.example.com' }", "{ exec: { command: /usr/local/bin/aws, args: [eks, get-token] } }", "It signs in through a program, which sluis doesn't run yet."],
    ["an auth provider", "{ server: 'https://k8s.example.com' }", "{ auth-provider: { name: oidc } }", "It signs in through a program, which sluis doesn't run yet."],
    ["a password", "{ server: 'https://k8s.example.com' }", "{ username: me, password: hunter2 }", "It signs in with a password, which sluis doesn't send."],
    ["no sign-in", "{ server: 'https://k8s.example.com' }", "{}", "kubectl's file has no sign-in for it."],
    ["plain http", "{ server: 'http://k8s.example.com' }", "{ token: abc }", "Its address isn't https, and sluis sends a sign-in only over https."],
    ["no check of the certificate", "{ server: 'https://k8s.example.com', insecure-skip-tls-verify: true }", "{ token: abc }", "It's set not to check the cluster's certificate, and sluis sends nothing to a cluster it can't check."],
    ["a proxy", "{ server: 'https://k8s.example.com', proxy-url: 'http://proxy:3128' }", "{ token: abc }", "It's reached through a proxy, which sluis doesn't do yet."],
    ["no address", "{}", "{ token: abc }", "kubectl's file has no address for its cluster."],
  ])("can't use a context with %s, and says why", async (_what, cluster, user, why) => {
    const { config, files, row } = await one(cluster, user);
    expect(row?.cant).toBe(why);
    await expect(signInOf(config, "x", files)).rejects.toThrow(KubeconfigError);
    await expect(signInOf(config, "x", files)).rejects.toThrow(`sluis can't use the context x: ${why}`);
  });

  it("names a sign-in program by its name alone", async () => {
    const { row } = await one("{ server: 'https://k8s.example.com' }", "{ exec: { command: /usr/local/bin/aws } }");
    expect(row).toMatchObject({ signIn: ["program"], program: "aws" });
  });

  it("takes http on this machine itself, where kubectl's proxy listens", async () => {
    const { row } = await one("{ server: 'http://127.0.0.1:8001' }", "{ token: abc }");
    expect(row?.cant).toBeUndefined();
  });
});

describe("a context's sign-in, for the client", () => {
  it("is read from the file's own lines", async () => {
    const signIn = await signInOf(await readKubeconfig(SETTING, TWO), "homelab", TWO);
    expect(signIn).toEqual({
      server: "https://k8s.example.com:6443",
      namespace: "sluis",
      ca: Buffer.from("the authority"),
      certificate: Buffer.from(CERTIFICATE),
      key: Buffer.from("the key"),
      token: TOKEN,
      serverName: "kubernetes.default",
    });
  });

  it("is read from the files a line points at, from that kubeconfig's own folder", async () => {
    const signIn = await signInOf(await readKubeconfig(SETTING, TWO), "minikube", TWO);
    expect(signIn).toEqual({
      server: "https://192.168.64.2:8443",
      namespace: "default",
      ca: Buffer.from("the local authority"),
      certificate: Buffer.from(CERTIFICATE),
      key: Buffer.from("the local key"),
    });
  });

  it("reads a token from the file a line names", async () => {
    const files = disk({ "/home/me/k": "clusters: [{ name: c, cluster: { server: 'https://k8s.example.com' } }]\nusers: [{ name: u, user: { tokenFile: token.txt } }]\ncontexts: [{ name: x, context: { cluster: c, user: u } }]", "/home/me/token.txt": `${TOKEN}\n` });
    const config = await readKubeconfig(["~/k"], files);
    expect((await signInOf(config, "x", files)).token).toBe(TOKEN);
    expect((await describeContexts(config, files))[0]).toMatchObject({ signIn: ["token"], tokenRunsOut: new Date(1_800_000_000_000).toISOString() });
  });

  it("refuses a context the files no longer have, and one whose key's file is gone", async () => {
    const config = await readKubeconfig(SETTING, TWO);
    await expect(signInOf(config, "elsewhere", TWO)).rejects.toThrow("kubectl's file no longer has a context elsewhere. Switch on one it has, in Settings under Terminals.");
    const without = disk({ "/home/me/.kube/config": LOCAL, "/home/me/.kube/profiles/client.crt": CERTIFICATE, "/home/me/.minikube/ca.crt": "ca" });
    await expect(signInOf(await readKubeconfig(["~/.kube/config"], without), "minikube", without)).rejects.toThrow("sluis can't use the context minikube: the file kubectl's file names for its client key couldn't be read.");
  });

  it("lists every file that is or holds a sign-in, so none is ever copied into a container", async () => {
    expect(sensitiveFiles(await readKubeconfig(SETTING, TWO), SETTING, TWO).sort()).toEqual([
      "/home/me/.kube/config",
      "/home/me/.kube/homelab.yaml",
      "/home/me/.kube/profiles/client.crt",
      "/home/me/.kube/profiles/client.key",
      "/home/me/.minikube/ca.crt",
    ]);
  });
});
