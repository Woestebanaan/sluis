/**
 * The mapping: which of a site's fields mean what, which type names count as which kind, and
 * which boards are read (PLAN.md section 8, and milestone 25's "after it"). It differs per Jira
 * site and per Azure DevOps process, so it can't be built in.
 *
 * Each part of it is a setting, a line of settings.jsonc (settings-list.ts; milestone 28), and
 * settings-values.ts puts the lines together into this shape for the readers and the writers.
 * The worker looks in each connected tool for what it offers (`MappingFound`: the fields that
 * look like story points, the sprint field, the boards). The first of each kind counts for a
 * setting until I choose another, so a new connection is read without anyone copying a field
 * id, and the page shows all of what was found to pick from.
 */
import { z } from "zod";
import { SOURCE_LABELS } from "./board";
import { isTimeZone } from "./dates";
import { kindSchema, prioritySchema, SOURCE_SLOT, sourceSchema, statusCategorySchema, type Source, type StatusCategory } from "./schemas";

const kindsSchema = z.record(z.string(), kindSchema);
const fieldId = (what: string) => z.string().trim().min(1, { error: `Name ${what}.` });

export const jiraMappingSchema = z.strictObject({
  /** The field an issue's estimate is in. Its id differs per site. */
  storyPointsField: fieldId("the field that holds an issue's story points, such as customfield_10016"),
  sprintField: fieldId("the field that holds an issue's sprint, such as customfield_10020"),
  /** Rank is customfield_10019 on most sites. */
  rankField: z.string().trim().min(1).default("customfield_10019"),
  /**
   * The custom field the timeline calls "Start date"; its id differs per site. Without it,
   * issues have a due date and no start (docs/notes/dates.md).
   */
  startDateField: z.string().trim().min(1).optional(),
  /** Overrides by issue type name. Otherwise the type's hierarchy level decides. */
  kinds: kindsSchema.default({}),
  /** Adds to or overrides the priority names we know, such as { Blocker: 1 }. */
  priorities: z.record(z.string(), prioritySchema).default({}),
});

const adoBoardRefSchema = z.strictObject({ project: z.string().min(1), team: z.string().min(1), backlog: z.string().min(1) });
export type AdoBoardRef = z.infer<typeof adoBoardRefSchema>;

export const adoMappingSchema = z.strictObject({
  /**
   * StoryPoints (Agile), Effort (Scrum, Basic), Size (CMMI). A list when projects use different
   * processes: each item uses the first one it has.
   */
  storyPointsField: z
    .union([z.string().trim().min(1), z.array(z.string().trim().min(1)).min(1, { error: "Name the field that holds a work item's story points, such as Microsoft.VSTS.Scheduling.StoryPoints." })])
    .transform((value) => (typeof value === "string" ? [value] : value)),
  /** Overrides by work item type name. Otherwise the type's category decides. */
  kinds: kindsSchema.default({}),
  /** Whether Azure DevOps' Resolved category counts as still in progress. */
  resolvedStatus: z.enum(["in_progress", "done"]).default("in_progress"),
  /** The field an item's start date is read from (PLAN.md M20). */
  startDateField: z.string().trim().min(1).default("Microsoft.VSTS.Scheduling.StartDate"),
  /** The fields an item's end date is read from: each item uses the first one that's set. */
  endDateFields: z
    .array(z.string().trim().min(1))
    .min(1, { error: "Name at least one field an end date is read from, such as Microsoft.VSTS.Scheduling.TargetDate." })
    .default(["Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"]),
  /**
   * Where the people who pick dates are. Azure DevOps stores a picked day as its midnight there,
   * in UTC, so a date is read as the day it is in this time zone (docs/notes/dates.md).
   */
  timeZone: z
    .string()
    .trim()
    .refine(isTimeZone, { error: "Not a time zone I know. Use a name such as Europe/Amsterdam." })
    .default("Europe/Amsterdam"),
  /** The team boards card placements are read from. */
  boards: z.array(adoBoardRefSchema).default([]),
});

/**
 * GitHub's part (PLAN.md M34). Every setting has an answer when it's left out, so a Project is
 * read before anything is filled in, and before sluis looked in it. The Project's fields for sprints, priority, points and dates
 * come later, each a step of its own.
 */
export const githubMappingSchema = z.strictObject({
  /** An issue type's name to its kind. A type that isn't named is a task, and Bug a bug (USUAL_KINDS). Its labels say nothing about its kind, as in the other tools (choice 10). */
  kinds: kindsSchema.default({}),
  /** A Status option's name to what it means, for an option whose name doesn't say (statusCategoryByName). */
  statuses: z.record(z.string(), statusCategorySchema).default({}),
});
export type GithubMapping = z.output<typeof githubMappingSchema>;

/**
 * What a Status option means, by its name, until Mapping says otherwise: GitHub's own three are
 * Todo, In Progress and Done, and a Project's own options are usually named after them. A name
 * that says nothing is to do, so its cards show as open work rather than as finished.
 */
export function statusCategoryByName(name: string): StatusCategory {
  const words = name.toLowerCase();
  if (/\b(done|closed|complete|completed|finished|shipped|released|merged)\b/.test(words)) return "done";
  if (/\b(in progress|progress|doing|review|active|started|ongoing|testing|wip)\b/.test(words)) return "in_progress";
  return "todo";
}

/** A tool's part is needed only when that tool is connected, and can be left out otherwise. */
export const mappingSchema = z.strictObject({
  jira: jiraMappingSchema.optional(),
  azureDevOps: adoMappingSchema.optional(),
  github: githubMappingSchema.optional(),
  /** The ids of the Jira boards placements and sprints are read from. */
  jiraBoards: z.array(z.number().int().positive()).default([]),
});
export type Mapping = z.output<typeof mappingSchema>;
export type JiraMapping = NonNullable<Mapping["jira"]>;
export type AdoMapping = NonNullable<Mapping["azureDevOps"]>;

/** No tool has a part, and no board is read: a new installation. */
export const NO_MAPPING: Mapping = { jiraBoards: [] };

export type MappingPart = "jira" | "azureDevOps" | "github";

/** Where the mapping is changed, as every message about it ends. */
export const SETTINGS_MAPPING = "Settings, under Mapping";

// ---------------------------------------------------------------------------
// What a tool offers
// ---------------------------------------------------------------------------

const fieldOptionSchema = z.object({ id: z.string(), name: z.string() });
export type FieldOption = z.infer<typeof fieldOptionSchema>;

/** When a tool was last looked in, and what couldn't be read then, in words for me. */
const lookSchema = { at: z.iso.datetime(), problems: z.array(z.string()).default([]) };

/** What a Jira site has to pick from. The first of each list is the likeliest. */
const jiraFoundSchema = z.object({
  ...lookSchema,
  /** Fields named like story points. A site often has two: one for company-managed projects, one for team-managed. */
  storyPoints: z.array(fieldOptionSchema).default([]),
  sprint: z.array(fieldOptionSchema).default([]),
  rank: z.array(fieldOptionSchema).default([]),
  /** Date fields named "Start date". */
  startDate: z.array(fieldOptionSchema).default([]),
  /** The boards of the connected projects. */
  boards: z.array(z.object({ id: z.number().int().positive(), name: z.string(), type: z.string(), project: z.string() })).default([]),
});
export type JiraFound = z.infer<typeof jiraFoundSchema>;

/** What an Azure DevOps organization has to pick from, in the connected projects. */
const adoFoundSchema = z.object({
  ...lookSchema,
  /** The estimate fields the projects' story types have: one per process in use. */
  storyPoints: z.array(z.string()).default([]),
  boards: z.array(adoBoardRefSchema).default([]),
});
export type AdoFound = z.infer<typeof adoFoundSchema>;

/** What the connected GitHub Projects have to map: their Status options and the issue types and labels their issues can have. */
const githubFoundSchema = z.object({
  ...lookSchema,
  /** Every Status option's name, over the Projects, in their order. */
  statuses: z.array(z.string()).default([]),
  /** The issue types' names. */
  types: z.array(z.string()).default([]),
});
export type GithubFound = z.infer<typeof githubFoundSchema>;

/** What was found in a connection, by its tool: each with the tool it's of. */
const FOUND_OF = {
  jira: jiraFoundSchema.extend({ tool: z.literal("jira") }),
  "azure-devops": adoFoundSchema.extend({ tool: z.literal("azure-devops") }),
  github: githubFoundSchema.extend({ tool: z.literal("github") }),
} satisfies Record<Source, z.ZodType>;
const foundPartSchema = z.discriminatedUnion("tool", [FOUND_OF.jira, FOUND_OF["azure-devops"], FOUND_OF.github]);
/** What was found in a connection of a tool. */
export type FoundOf<Tool extends Source = Source> = Extract<z.infer<typeof foundPartSchema>, { tool: Tool }>;

/** What was kept before a connection had a name of its own says no tool: it's of the tool its name is. */
const withTools = (found: unknown): unknown =>
  typeof found !== "object" || found === null
    ? found
    : Object.fromEntries(
        Object.entries(found).map(([name, part]: [string, unknown]) => {
          const tool = sourceSchema.options.find((one) => SOURCE_SLOT[one] === name);
          return [name, typeof part === "object" && part !== null && !("tool" in part) && tool ? { ...part, tool } : part];
        }),
      );

/**
 * What the worker found in each connection it looked in, by the connection's name (PLAN.md
 * M40): what its site, organization or Projects have to pick from, and when it looked.
 */
export const mappingFoundSchema = z.preprocess(withTools, z.record(z.string(), foundPartSchema));
export type MappingFound = z.infer<typeof mappingFoundSchema>;

/** What was found in a connection, when it's of the tool asked for. */
export function foundIn<Tool extends Source>(found: MappingFound | undefined, connection: string, tool: Tool): FoundOf<Tool> | undefined {
  const part = found && Object.hasOwn(found, connection) ? found[connection] : undefined;
  return part?.tool === tool ? (part as FoundOf<Tool>) : undefined;
}

/** Bug is a bug in every tool, whatever level or category its type has: what counts for a tool sluis looked in, until I say otherwise. */
export const USUAL_KINDS = { Bug: "bug" } as const;
/** Each part's tool by name. */
export const MAPPING_PART_TOOL: Record<MappingPart, string> = { jira: SOURCE_LABELS.jira, azureDevOps: SOURCE_LABELS["azure-devops"], github: SOURCE_LABELS.github };
/** What a look that found nothing to map means, by tool. */
const NOTHING_FOUND: Record<Source, string> = {
  jira: "sluis found no field named like story points, or no sprint field, on this site",
  "azure-devops": "sluis found no estimate field it knows on the projects' story type",
  github: "sluis found no Status field on the Project",
};

/** Why a connection can't be read or written yet: its part of the mapping is missing. Says what was tried and what to do. `looked` is what was found in it, if sluis looked. */
export function missingMapping(connection: { title: string; tool: Source }, looked: Pick<FoundOf, "problems"> | undefined): string {
  const why = !looked
    ? "sluis hasn't looked in it yet"
    : looked.problems.length > 0
      ? `sluis looked and couldn't read what it needs: ${looked.problems.join(" ")}`
      : NOTHING_FOUND[connection.tool];
  // What couldn't be read ends in a full stop of its own.
  return `${connection.title}'s fields aren't known yet: ${why.replace(/[.\s]+$/, "")}. Fill them in on ${SETTINGS_MAPPING}.`;
}
