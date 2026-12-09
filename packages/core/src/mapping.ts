/**
 * The mapping: which of a site's fields mean what, which type names count as which kind, and
 * which boards are read (PLAN.md section 8, and milestone 25's "after it"). It differs per Jira
 * site and per Azure DevOps process, so it can't be built in.
 *
 * It's kept on the settings page (packages/db/src/settings.ts), where it used to be a file,
 * mapping.yaml. The worker looks in each connected tool for what it offers (`MappingFound`: the
 * fields that look like story points, the sprint field, the boards) and fills in a tool's part
 * the first time, so a new connection is read without anyone copying a field id. The page shows
 * what was found to pick from. The same shape is still read from a mapping.yaml once, to bring
 * an earlier installation's mapping along (packages/connectors/src/config.ts).
 */
import { z } from "zod";
import { isTimeZone } from "./dates";
import { kindSchema, prioritySchema, type Source } from "./schemas";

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

/** A tool's part is needed only when that tool is connected, and can be left out otherwise. */
export const mappingSchema = z.strictObject({
  jira: jiraMappingSchema.optional(),
  azureDevOps: adoMappingSchema.optional(),
  /** The ids of the Jira boards placements and sprints are read from. */
  jiraBoards: z.array(z.number().int().positive()).default([]),
});
export type Mapping = z.output<typeof mappingSchema>;
export type JiraMapping = NonNullable<Mapping["jira"]>;
export type AdoMapping = NonNullable<Mapping["azureDevOps"]>;

/** No tool has a part, and no board is read: a new installation. */
export const NO_MAPPING: Mapping = { jiraBoards: [] };

export type MappingPart = "jira" | "azureDevOps";
export const MAPPING_PART: Record<Source, MappingPart> = { jira: "jira", "azure-devops": "azureDevOps" };

/** Where the mapping is changed, as every message about it ends. */
export const SETTINGS_MAPPING = "Settings, under Mapping";

// ---------------------------------------------------------------------------
// What the page sends
// ---------------------------------------------------------------------------

/** Jira's part as the page saves it: its fields, and which of its boards are read. */
export const jiraMappingInputSchema = z.strictObject({ fields: jiraMappingSchema, boards: mappingSchema.shape.jiraBoards });
export type JiraMappingInput = z.input<typeof jiraMappingInputSchema>;
/** Azure DevOps's part as the page saves it. Its boards are among its fields. */
export const adoMappingInputSchema = z.strictObject({ fields: adoMappingSchema });
export type AdoMappingInput = z.input<typeof adoMappingInputSchema>;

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

export const mappingFoundSchema = z.object({ jira: jiraFoundSchema.optional(), azureDevOps: adoFoundSchema.optional() });
export type MappingFound = z.infer<typeof mappingFoundSchema>;

/** Bug is a bug in both tools, whatever level or category its type has: what mapping.yaml's example said. */
const USUAL_KINDS = { Bug: "bug" } as const;

/**
 * Jira's part from what its site offers: the first field of each kind. Undefined when the site
 * has no field named like story points or no sprint field, which only I can settle. No board is
 * picked: which ones to read is mine to say.
 */
export function jiraMappingFrom(found: JiraFound): JiraMapping | undefined {
  const [points] = found.storyPoints;
  const [sprint] = found.sprint;
  if (!points || !sprint) return undefined;
  const [rank] = found.rank;
  const [start] = found.startDate;
  return jiraMappingSchema.parse({
    storyPointsField: points.id,
    sprintField: sprint.id,
    ...(rank ? { rankField: rank.id } : {}),
    ...(start ? { startDateField: start.id } : {}),
    kinds: USUAL_KINDS,
  });
}

/** Azure DevOps's part from what its projects offer. Undefined when no story type has an estimate field we know. */
export function adoMappingFrom(found: AdoFound): AdoMapping | undefined {
  if (found.storyPoints.length === 0) return undefined;
  return adoMappingSchema.parse({ storyPointsField: found.storyPoints, kinds: USUAL_KINDS });
}

/**
 * The mapping with each part it lacks filled in from what was found, and which parts those
 * were. A part that's there is never touched: what I saved stays.
 */
export function fillMapping(mapping: Mapping, found: MappingFound): { mapping: Mapping; filled: MappingPart[] } {
  const jira = !mapping.jira && found.jira ? jiraMappingFrom(found.jira) : undefined;
  const azureDevOps = !mapping.azureDevOps && found.azureDevOps ? adoMappingFrom(found.azureDevOps) : undefined;
  return {
    mapping: { ...mapping, ...(jira ? { jira } : {}), ...(azureDevOps ? { azureDevOps } : {}) },
    filled: [...(jira ? ["jira" as const] : []), ...(azureDevOps ? ["azureDevOps" as const] : [])],
  };
}

/** Why a connected tool can't be read or written yet: its part of the mapping is missing. Says what was tried and what to do. */
export function missingMapping(part: MappingPart, found: MappingFound | undefined): string {
  const tool = part === "jira" ? "Jira" : "Azure DevOps";
  const looked = found?.[part];
  const why = !looked
    ? "sluis hasn't looked in it yet"
    : looked.problems.length > 0
      ? `sluis looked and couldn't read what it needs: ${looked.problems.join(" ")}`
      : part === "jira"
        ? "sluis found no field named like story points, or no sprint field, on this site"
        : "sluis found no estimate field it knows on the projects' story type";
  // What couldn't be read ends in a full stop of its own.
  return `${tool}'s fields aren't known yet: ${why.replace(/[.\s]+$/, "")}. Fill them in on ${SETTINGS_MAPPING}.`;
}
