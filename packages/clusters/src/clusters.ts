/**
 * Every cluster sluis may use, as the api's terminals part asks for them (PLAN.md M31): what
 * kubectl's files hold, for the settings page, and the cluster of a context I enabled.
 *
 * A context is used at the address it was enabled with and no other (hard rule 9; the plan's
 * "A context is enabled by its name and its address together"). That's held here, at every call
 * and every stream, since kubectl's files are other programs' to change between two.
 */
import { connect } from "./client";
import { describeContexts, KubeconfigError, readKubeconfig, sensitiveFiles, signInOf, type ContextDescription, type Kubeconfig } from "./kubeconfig";
import { terminalsOn, type TerminalCluster } from "./terminal";

/** What kubectl's files hold, read now: nothing of it is a sign-in. */
export interface KubeconfigLook {
  files: Kubeconfig["files"];
  contexts: ContextDescription[];
  /** Every file that is or holds a sign-in, by its whole path: none may be copied into a container. */
  sensitive: string[];
}

export interface Clusters {
  /** Reads kubectl's files, as the setting names them. */
  read(files: readonly string[]): Promise<KubeconfigLook>;
  /** The cluster of a context, used only while kubectl's files still have it at this address. */
  on(files: readonly string[], context: { name: string; server: string }): TerminalCluster;
}

/** An address as kubectl's file and the setting may each write it: without a slash at its end. */
export const sameAddress = (one: string, other: string): boolean => one.trim().replace(/\/+$/, "") === other.trim().replace(/\/+$/, "");

/** The clusters of kubectl's own files. */
export function clustersOfKubectl(): Clusters {
  return {
    read: async (files) => {
      const config = await readKubeconfig(files);
      return { files: config.files, contexts: await describeContexts(config), sensitive: sensitiveFiles(config, files) };
    },
    on: (files, context) =>
      terminalsOn(
        connect(async () => {
          const signIn = await signInOf(await readKubeconfig(files), context.name);
          if (!sameAddress(signIn.server, context.server)) {
            throw new KubeconfigError(`kubectl's file now has another address for the context ${context.name} than the one you switched on. Switch it on again in Settings, under Terminals, if that's right.`);
          }
          return signIn;
        }),
      ),
  };
}
