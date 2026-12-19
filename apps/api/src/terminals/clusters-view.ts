/**
 * Settings › Terminals' clusters (PLAN.md M31, "Clusters"): kubectl's files as the setting names
 * them, and their contexts, each with where it is, how it signs in and whether I enabled it.
 * Only an enabled context's cluster is asked whether it answers and whether its namespace was
 * made ready, and only at the address it was enabled with. Nothing here is a sign-in: the rows
 * are what `packages/clusters` describes, which holds none (CLAUDE.md, hard rules 7 and 9). The
 * namespace's YAML goes with them, for the kubectl that makes a cluster ready. An enabled one
 * also carries what its last test or terminal found of its network, at the address it was
 * enabled with (PLAN.md M31, "Does the cluster hold the network?").
 */
import { TERMINALS_NAMESPACE, type ClusterLook, type ClusterNetwork, type ClusterRow, type ClustersView, type EnabledContext, type KubeconfigSeparator } from "@planner/core";
import { ClusterError, KubeconfigError, namespaceYaml, sameAddress, type Clusters } from "@planner/clusters";

const UNEXPECTED = "sluis couldn't look at this cluster. Try again, and look at this app's log if it stays this way.";

/** One look at an enabled context's cluster. Never throws: what went wrong is what it says. */
export async function lookAt(clusters: Clusters, files: readonly string[], context: EnabledContext): Promise<ClusterLook> {
  try {
    const cluster = clusters.on(files, context);
    // Together, so a look takes as long as before. The most a terminal can use is said of a cluster that's ready alone.
    const [look, limits] = await Promise.all([cluster.look(), cluster.limits().catch(() => ({}))]);
    return look.state === "ready" && Object.keys(limits).length > 0 ? { ...look, limits } : look;
  } catch (error) {
    if (error instanceof KubeconfigError || error instanceof ClusterError) return { state: "silent", said: error.message };
    return { state: "silent", said: UNEXPECTED };
  }
}

export interface ClustersViewOptions {
  files: readonly string[];
  enabled: readonly EnabledContext[];
  separator: KubeconfigSeparator;
  /** What was found last of each cluster's network, by its context's name and address. */
  networks?: readonly (ClusterNetwork & { context: string; server: string })[];
}

export async function clustersView(clusters: Clusters, options: ClustersViewOptions): Promise<ClustersView> {
  const { files, enabled } = options;
  const read = await clusters.read(files);
  const rows = await Promise.all(
    read.contexts.map(async (context): Promise<ClusterRow> => {
      const mine = enabled.find((one) => one.name === context.name);
      const moved = mine !== undefined && !sameAddress(mine.server, context.server);
      const { program, ...row } = context;
      const looked = mine && !moved && !context.cant ? await lookAt(clusters, files, mine) : undefined;
      const found = mine && !moved ? options.networks?.find((one) => one.context === mine.name && sameAddress(one.server, mine.server)) : undefined;
      const network = found ? (({ context: _context, server: _server, ...rest }) => rest)(found) : undefined;
      return {
        ...row,
        ...(program && context.cant ? { cant: `It signs in through a program, ${program}, which sluis doesn't run yet.` } : {}),
        enabled: mine !== undefined,
        moved,
        ...(looked ? { state: looked.state, ...(looked.said ? { said: looked.said } : {}), ...(looked.limits ? { limits: looked.limits } : {}) } : {}),
        ...(network ? { network } : {}),
      };
    }),
  );
  // A context I enabled that kubectl's files no longer have stays listed, so it can be switched off.
  const gone = enabled
    .filter((mine) => !read.contexts.some((context) => context.name === mine.name))
    .map((mine): ClusterRow => ({ name: mine.name, cluster: "", user: "", server: mine.server, namespace: "", file: "", signIn: [], cant: "kubectl's file no longer has this context.", enabled: true, moved: false }));
  return { files: read.files, separator: options.separator, contexts: [...rows, ...gone], namespace: TERMINALS_NAMESPACE, namespaceYaml: namespaceYaml() };
}
