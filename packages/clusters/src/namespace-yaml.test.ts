/** The namespace's YAML (namespace-yaml.ts): that it's YAML Kubernetes takes, that a shell carries it as it is, and that it holds what the plan says a namespace is made ready with. */
import { NOTHING_BY_ITSELF, TERMINALS_NAMESPACE } from "@planner/core";
import { parseAllDocuments } from "yaml";
import { describe, expect, it } from "vitest";
import { namespaceYaml } from "./namespace-yaml";

interface Thing {
  kind: string;
  metadata: { name: string; namespace?: string; labels?: Record<string, string> };
  [key: string]: unknown;
}
const things = parseAllDocuments(namespaceYaml()).map((document) => document.toJS() as Thing);
const one = (kind: string) => things.find((thing) => thing.kind === kind);

describe("the namespace's YAML", () => {
  it("goes inside a here-document and a here-string as it is: plain ASCII, and no line where either would end", () => {
    expect(namespaceYaml()).toMatch(/^[\x20-\x7e\n]*$/);
    expect(namespaceYaml().split("\n").filter((line) => line === "EOF" || line.startsWith("'@"))).toEqual([]);
  });

  it("is YAML without a mistake, of these things in this order", () => {
    expect(parseAllDocuments(namespaceYaml()).flatMap((document) => document.errors)).toEqual([]);
    expect(things.map((thing) => thing.kind)).toEqual(["Namespace", "ValidatingAdmissionPolicy", "ValidatingAdmissionPolicyBinding", "ResourceQuota", "LimitRange", "NetworkPolicy", "ServiceAccount", "Role", "RoleBinding"]);
  });

  it("makes the namespace at the baseline level, and puts everything else in it", () => {
    expect(one("Namespace")?.metadata).toMatchObject({ name: TERMINALS_NAMESPACE, labels: { "pod-security.kubernetes.io/enforce": "baseline" } });
    for (const thing of things.filter((thing) => !["Namespace", "ValidatingAdmissionPolicy", "ValidatingAdmissionPolicyBinding"].includes(thing.kind))) expect(thing.metadata.namespace, thing.kind).toBe(TERMINALS_NAMESPACE);
  });

  it("refuses a pod without a user namespace of its own, and one with the cluster's token, in that namespace alone", () => {
    expect(one("ValidatingAdmissionPolicy")).toMatchObject({
      spec: { failurePolicy: "Fail", validations: [{ expression: "has(object.spec.hostUsers) && object.spec.hostUsers == false" }, { expression: "has(object.spec.automountServiceAccountToken) && object.spec.automountServiceAccountToken == false" }] },
    });
    expect(one("ValidatingAdmissionPolicyBinding")).toMatchObject({ spec: { validationActions: ["Deny"], matchResources: { namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": TERMINALS_NAMESPACE } } } } });
  });

  it("lets nothing through by itself, under the name sluis looks for", () => {
    expect(one("NetworkPolicy")).toMatchObject({ metadata: { name: NOTHING_BY_ITSELF }, spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"] } });
    expect((one("NetworkPolicy")?.spec as Record<string, unknown>).egress).toBeUndefined();
  });

  it("gives sluis's account what a terminal takes and no more: no secret read, nothing outside the namespace", () => {
    const rules = one("Role")?.rules as { apiGroups: string[]; resources: string[]; verbs: string[] }[];
    expect(Object.fromEntries(rules.flatMap((rule) => rule.resources.map((resource) => [resource, rule.verbs])))).toEqual({
      jobs: ["create", "get", "list", "watch", "patch", "delete"],
      pods: ["get", "list", "watch"],
      "pods/attach": ["get", "create"],
      "pods/exec": ["get", "create"],
      "pods/log": ["get"],
      secrets: ["create", "delete"],
      networkpolicies: ["create", "get", "list", "delete"],
      resourcequotas: ["get", "list"],
      events: ["get", "list"],
    });
    expect(things.some((thing) => thing.kind.startsWith("Cluster"))).toBe(false);
    expect(one("ServiceAccount")).toMatchObject({ automountServiceAccountToken: false });
  });
});
