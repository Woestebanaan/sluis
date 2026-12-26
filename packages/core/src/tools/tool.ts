/**
 * What a tool is, as data (PLAN.md M40, part 3): everything Jira, Azure DevOps and GitHub do
 * differently that needs no request to say. Each tool has one description (`jira.ts`,
 * `azure-devops.ts`, `github.ts`), `index.ts` lists them, and the rest of the code asks by the
 * tool's name. A tool that lacks a part doesn't compile.
 *
 * Not here, each in its own layer's one list of tools: how a tool is read and changed
 * (`packages/connectors/src/<tool>/`), how its items look (`apps/web/src/components/tool-style.tsx`)
 * and how its ids sort (`packages/db/src/list.ts`). A connection's lines and its mapping's are
 * still in the list of settings by the tool's name, until connections go by a name of their own
 * (M40's step after this one).
 */
import type { Relation } from "../schemas";

/**
 * What a tool holds a parent to (PLAN.md M34, "What a parent is held to, by tool").
 *
 * - `levels`: the kinds decide. A parent is one backlog level up (Epic, Feature, Story, Task), as
 *   Jira enforces and Azure DevOps' backlog expects. `features`: whether Feature usually sits
 *   between Epic and Story, until a project's own types say (HierarchyOptions); `bugUnderStory`:
 *   whether a bug may also sit under a story, as Azure DevOps' "bugs as tasks" has it.
 * - `any`: any item under any other, whatever their kinds, as GitHub's sub-issues are.
 *
 * `sameProject`: whether a parent has to be in the item's own project. `maxChildren` and
 * `maxLevelsBelow` are the tool's own limits, where it has them: GitHub takes 100 sub-issues
 * under one issue and eight levels of them under the top one (docs/notes/github-api.md).
 */
export type ParentRule = ({ kinds: "levels"; features: boolean; bugUnderStory: boolean } | { kinds: "any" }) & {
  sameProject: boolean;
  maxChildren?: number;
  maxLevelsBelow?: number;
};

export interface ToolDescription {
  /** What it's called: "Azure DevOps". */
  label: string;
  /** Its place wherever the tools are side by side: the lowest first. */
  order: number;

  id: {
    /** How an id starts here: `jira:`, `ado:`, `gh:`. An item's, a sprint's, a board's and a field's start the same. */
    prefix: string;
    /**
     * Whether the tool's own ids are one site's, so that sluis's ids say their connection
     * (`jira:work/SHOP-14`): a Jira key and an Azure DevOps number are another item on another
     * site. Not where the tool's ids are whole already, as a GitHub issue's is with its
     * repository (PLAN.md M40, "In the ids").
     */
    ofConnection: boolean;
    /** An item's own id as the tool writes it: "SHOP-14", "#1207", "owner/repo#12". */
    shown(externalId: string): string;
    /** An item's own id as the tool keeps it, for an example of one: "SHOP-14", "1207", "acme/shop#12". No item is meant by it. */
    example: string;
    /** The tool's own id for what I typed, as "#1207" or "shop-14"; undefined when it isn't one of this tool's. No two tools take the same text. */
    typed(text: string): string | undefined;
  };

  /** What the tool calls things, where the tools differ. */
  words: {
    /** A new one of its items: "issue", "work item". */
    item: string;
    /** Where an item stands: "status", "state". */
    state: string;
    /** "sprint", "iteration". */
    sprint: string;
    /** "tag", "label". */
    label: { one: string; many: string };
    /** An item's end: Azure DevOps' Target date, Jira's Due date. */
    endDate: string;
    /** A link to a web address, in a sentence: "a remote link". */
    addressLink: string;
    /** What a description written here as Markdown reaches the tool as. */
    descriptionFormat: string;
    /** What connecting it takes, in a few words. */
    connectionNeeds: string;
  };

  /** What a parent is held to. */
  parents: ParentRule;
  /** Whether a sprint holds other sprints: Azure DevOps' iterations do, as "Release 1" holds "Release 1\Sprint 3". */
  sprintsNest: boolean;

  links: {
    /** The links between two items it has. */
    types: readonly Relation["type"][];
    /** Its own link type for a link to a web address; null where it has none. */
    toAddress: string | null;
  };

  labels: {
    /** The most of them it takes on one item, where it has a limit. */
    mostOnOneItem?: number;
  };

  /** What a delete is. `offered` is null where sluis deletes nothing of it: a GitHub issue (PLAN.md M34, choice 5). */
  delete: {
    offered: {
      /** What a delete does, in a line: what reverting a create comes to. */
      does: string;
      /** The same in full, where I'm asked before it's done. */
      means: string;
      /** What its button says. */
      button: string;
    } | null;
    /** Why a delete that was applied can't be reverted here. */
    done: string;
  };

  /** Why its descriptions take no image from here; left out where they do. */
  imagesRefused?: string;

  /**
   * What an agent is told of this tool alone, where nothing else here says it (apps/agent's
   * prompt, while the tool is in use): `about` as a line of its own, `retyping` after how an
   * item's type is changed.
   */
  agent: { about?: string; retyping?: string };
}
