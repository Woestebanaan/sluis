/**
 * What makes a cluster ready for terminals, as YAML (PLAN.md M31, "How sluis and the cluster
 * meet"; docs/notes/terminals.md, "The first box, on Minikube", where it was tried). Settings ›
 * Terminals writes it inside the kubectl that applies it (`makeReadyCommands` in
 * packages/core/src/terminals.ts), to copy and run: no file to save first. sluis never applies
 * it: whoever may make a namespace on the cluster does, once.
 *
 * sluis starts nothing in a namespace where its NetworkPolicy isn't found (`lookAtCluster` in
 * terminal.ts). Its Role is all sluis asks of a cluster: a change here is a change of what sluis
 * may do there. Plain ASCII and no line that is only EOF, so a here-document, PowerShell's
 * here-string and Windows PowerShell's pipe into kubectl all carry it as it is.
 */
import { NAMESPACE_MEMORY_GB, NOTHING_BY_ITSELF, TERMINALS_NAMESPACE } from "@planner/core";

/** The YAML, as Settings shows it inside the kubectl that applies it. */
export const namespaceYaml = (): string => `# Makes a cluster ready for sluis's terminals. Apply it once, signed in as someone who may.
# What it makes:
# - the namespace sluis, at Kubernetes' baseline level: no privileged container, and none that
#   asks for the machine's own files, network or processes;
# - a rule that refuses a pod there without a user namespace of its own (root in a container
#   is then nobody on the machine) or with a token of the cluster in it;
# - a limit on what the terminals may use together, the ResourceQuota below: ${NAMESPACE_MEMORY_GB} GB of
#   memory and 16 terminals. Change it to what your cluster has room for;
# - a network that lets nothing in or out by itself: sluis adds to it per terminal;
# - an account, sluis, with what sluis needs in this namespace and no more, for a sign-in made
#   for sluis. With your own sign-in you don't need it.
apiVersion: v1
kind: Namespace
metadata:
  name: ${TERMINALS_NAMESPACE}
  labels:
    pod-security.kubernetes.io/enforce: baseline
    pod-security.kubernetes.io/warn: baseline
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata:
  name: sluis-terminals
spec:
  failurePolicy: Fail
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        apiVersions: ["v1"]
        operations: ["CREATE"]
        resources: ["pods"]
  validations:
    - expression: "has(object.spec.hostUsers) && object.spec.hostUsers == false"
      message: "A pod in sluis's namespace needs a user namespace of its own (hostUsers: false)."
    - expression: "has(object.spec.automountServiceAccountToken) && object.spec.automountServiceAccountToken == false"
      message: "A pod in sluis's namespace gets no token of the cluster (automountServiceAccountToken: false)."
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata:
  name: sluis-terminals
spec:
  policyName: sluis-terminals
  validationActions: ["Deny"]
  matchResources:
    namespaceSelector:
      matchLabels:
        kubernetes.io/metadata.name: ${TERMINALS_NAMESPACE}
---
apiVersion: v1
kind: ResourceQuota
metadata:
  name: sluis-terminals
  namespace: ${TERMINALS_NAMESPACE}
spec:
  hard:
    pods: "16"
    requests.cpu: "4"
    requests.memory: 8Gi
    limits.memory: ${NAMESPACE_MEMORY_GB}Gi
---
apiVersion: v1
kind: LimitRange
metadata:
  name: sluis-terminals
  namespace: ${TERMINALS_NAMESPACE}
spec:
  limits:
    - type: Container
      defaultRequest:
        cpu: 100m
        memory: 256Mi
      default:
        memory: 2Gi
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: ${NOTHING_BY_ITSELF}
  namespace: ${TERMINALS_NAMESPACE}
spec:
  podSelector: {}
  policyTypes: ["Ingress", "Egress"]
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: sluis
  namespace: ${TERMINALS_NAMESPACE}
automountServiceAccountToken: false
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: sluis-terminals
  namespace: ${TERMINALS_NAMESPACE}
rules:
  - apiGroups: ["batch"]
    resources: ["jobs"]
    verbs: ["create", "get", "list", "watch", "patch", "delete"]
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list", "watch"]
  - apiGroups: [""]
    resources: ["pods/attach", "pods/exec"]
    verbs: ["get", "create"]
  - apiGroups: [""]
    resources: ["pods/log"]
    verbs: ["get"]
  - apiGroups: [""]
    resources: ["secrets"]
    verbs: ["create", "delete"]
  - apiGroups: ["networking.k8s.io"]
    resources: ["networkpolicies"]
    verbs: ["create", "get", "list", "delete"]
  - apiGroups: [""]
    resources: ["resourcequotas"]
    verbs: ["get", "list"]
  - apiGroups: ["", "events.k8s.io"]
    resources: ["events"]
    verbs: ["get", "list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: sluis-terminals
  namespace: ${TERMINALS_NAMESPACE}
subjects:
  - kind: ServiceAccount
    name: sluis
    namespace: ${TERMINALS_NAMESPACE}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: sluis-terminals
`;
