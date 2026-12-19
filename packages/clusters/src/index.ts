/**
 * The one place that talks to a Kubernetes cluster (PLAN.md M31; CLAUDE.md, hard rule 9). Only
 * the terminals' part of the api imports it (.dependency-cruiser.cjs).
 */
export { ClusterError, type ContainerStream } from "./client";
export { clustersOfKubectl, sameAddress, type Clusters } from "./clusters";
export { endedForMemoryWords } from "./memory-guard";
export { KubeconfigError } from "./kubeconfig";
export { namespaceYaml } from "./namespace-yaml";
export { pretendClusters } from "./pretend";
export { linkStaysInside, pathInside, readTar, TarError, tarEnd, tarHeader, tarPadding, type TarEntry } from "./tar";
export { SESSION_END, type McpOpening } from "./mcp";
export type { McpCommand, McpHold, PodLook, Progress, ProgressWatch, TerminalCluster, TerminalSpec, WorkspaceFile } from "./terminal";
