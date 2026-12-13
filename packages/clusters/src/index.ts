/**
 * The one place that talks to a Kubernetes cluster (PLAN.md M31; CLAUDE.md, hard rule 9). Only
 * the terminals' part of the api imports it (.dependency-cruiser.cjs).
 */
export { ClusterError } from "./client";
export { clustersOfKubectl, sameAddress, type Clusters } from "./clusters";
export { KubeconfigError } from "./kubeconfig";
export { namespaceFile } from "./namespace-file";
export { pretendClusters } from "./pretend";
