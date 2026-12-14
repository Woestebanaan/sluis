/** The connection to a cluster (client.ts): what a call's answer becomes, on what Minikube answered (replay.ts). */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ClusterError } from "./client";
import { replay, SIGN_IN, type Recorded } from "./replay";

const failure = async (answer: Recorded | { status: number; body: unknown }): Promise<ClusterError> => {
  const { cluster } = replay([[/./, answer]]);
  const error = await cluster.call("GET", "/anything", z.looseObject({})).catch((caught: unknown) => caught);
  if (!(error instanceof ClusterError)) throw new Error("The call didn't fail as a ClusterError.");
  return error;
};

describe("a call to a cluster", () => {
  it("gives the answer, checked", async () => {
    const { cluster, calls } = replay([[/^GET /, "ready"]]);
    const policy = await cluster.call("GET", "/apis/networking.k8s.io/v1/namespaces/sluis/networkpolicies/sluis-nothing-by-itself", z.looseObject({ metadata: z.looseObject({ name: z.string() }) }));
    expect(policy.metadata.name).toBe("sluis-nothing-by-itself");
    expect(calls).toEqual([{ method: "GET", path: "/apis/networking.k8s.io/v1/namespaces/sluis/networkpolicies/sluis-nothing-by-itself" }]);
    expect(await cluster.namespace()).toBe("sluis");
  });

  it.each([
    ["notReady", "missing", 'The cluster said: networkpolicies.networking.k8s.io "sluis-nothing-by-itself" not found'],
    ["badToken", "refused", "The cluster doesn't take this context's sign-in. If its token ran out, renew it in kubectl's file."],
    ["accountMayNot", "refused", 'The cluster doesn\'t allow this context that: secrets is forbidden: User "system:serviceaccount:sluis:sluis" cannot list resource "secrets" in API group "" in the namespace "sluis"'],
    ["jobAgain", "conflict", 'The cluster said: jobs.batch "sluis-fixture" already exists'],
    ["ruleRefused", "rejected", "The cluster said: pods \"sluis-fixture-refused\" is forbidden: ValidatingAdmissionPolicy 'sluis-terminals' with binding 'sluis-terminals' denied request: A pod in sluis's namespace needs a user namespace of its own (hostUsers: false)."],
  ] as const)("says what went wrong with %s, in the cluster's words", async (answer, problem, message) => {
    const error = await failure(answer);
    expect(error.problem).toBe(problem);
    expect(error.message).toBe(message);
  });

  it("takes a quota's refusal as a refusal of what was sent, not of who sent it", async () => {
    const error = await failure({ status: 403, body: { kind: "Status", reason: "Forbidden", message: 'pods "x" is forbidden: exceeded quota: sluis-terminals, requested: limits.memory=100Gi' } });
    expect(error.problem).toBe("rejected");
  });

  it("never repeats a page that something in front of the cluster answered with", async () => {
    const error = await failure({ status: 502, body: "<html>Bad gateway, with a lot of text</html>" });
    expect(error).toMatchObject({ problem: "failed", message: "The cluster said: It answered 502." });
  });

  it("refuses an answer that isn't JSON, and one of another shape, without repeating it", async () => {
    const page = replay([[/./, { status: 200, body: "<html>a sign-in page</html>" }]]);
    await expect(page.cluster.call("GET", "/x", z.looseObject({}))).rejects.toThrow("The cluster's answer wasn't the JSON its API gives. Check the address in kubectl's file: something else may answer there.");
    const other = replay([[/./, "ready"]]);
    await expect(other.cluster.call("GET", "/x", z.object({ items: z.array(z.unknown()) }))).rejects.toThrow("The cluster's answer wasn't of the shape its API gives. Check the address in kubectl's file, and the cluster's version.");
  });

  it("never puts the sign-in into an error", async () => {
    for (const answer of ["badToken", "accountMayNot", "notReady"] as const) expect((await failure(answer)).message).not.toContain(SIGN_IN.token);
  });
});
