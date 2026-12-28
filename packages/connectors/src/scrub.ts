/**
 * Removes tokens, emails, names and free text from recorded responses, so they can
 * be committed (CLAUDE.md, hard rule 7). What's left is the shape of the responses,
 * which is all the tests need.
 *
 * Azure DevOps returns every field on a work item, including custom ones that could
 * hold anything, so those fields are kept by allowlist. Everything else goes by key
 * or by shape. A field's own description (PLAN.md M35: Jira's create screens, Azure DevOps'
 * field lists) keeps its shape, and a custom field's name and every value a field offers get
 * stand-ins, because people name them after teams and customers. findLeaks is the last check:
 * the recorder refuses to write a file it flags.
 */

export interface ScrubOptions {
  /** Values that must never appear, with a label for the error: the tokens. */
  secrets: { label: string; value: string }[];
  /** Real names to replace everywhere, whole words only: projects, teams, the organization. */
  replacements: { from: string; to: string }[];
}

const PLACEHOLDER_TEXT = "Scrubbed text.";
const PLACEHOLDER_URL = "https://example.com/scrubbed";
const EXAMPLE_DOMAIN = "example.com";

/** Azure DevOps fields worth keeping. WEF_ fields hold board positions and are kept too. */
const ADO_FIELDS = new Set([
  "System.Id",
  "System.Rev",
  "System.TeamProject",
  "System.WorkItemType",
  "System.Title",
  "System.State",
  "System.CreatedDate",
  "System.ChangedDate",
  "System.Description",
  "System.AssignedTo",
  "System.ChangedBy",
  "System.Tags",
  "System.IterationPath",
  "System.Parent",
  "Microsoft.VSTS.Common.Priority",
  "Microsoft.VSTS.Common.StackRank",
  "Microsoft.VSTS.Common.BacklogPriority",
  "Microsoft.VSTS.Scheduling.RemainingWork",
  "Microsoft.VSTS.Scheduling.StoryPoints",
  "Microsoft.VSTS.Scheduling.Effort",
  "Microsoft.VSTS.Scheduling.Size",
  // Planning dates (docs/notes/dates.md): moments, nothing a person typed.
  "Microsoft.VSTS.Scheduling.StartDate",
  "Microsoft.VSTS.Scheduling.TargetDate",
  "Microsoft.VSTS.Scheduling.DueDate",
  "Microsoft.VSTS.Scheduling.FinishDate",
  "Microsoft.VSTS.TCM.ReproSteps",
]);

/** Dropped wherever they appear. Nothing reads them, and avatars and links can identify people. */
const DROP_KEYS = new Set([
  "avatarUrls",
  "imageUrl",
  "iconUrl",
  "_links",
  "avatar",
  "displayUrlConfluence",
  "displayUrlServicedeskHelpCenter",
  "serverTitle",
  "lead",
  "creator",
  "reporter",
  "properties",
  // A board's own JQL, which can name anything.
  "subQuery",
  // Opaque, and could encode anything. Without it a replay stops after the page it has.
  "nextPageToken",
]);

/** A Jira issue's own fields: the custom ones, and Jira's own that name what people chose (components, versions) or hold their words. */
const JIRA_OWN_FIELD = /^customfield_\d+$/;
const JIRA_OWN_SYSTEM_FIELDS = new Set(["components", "fixVersions", "versions", "environment"]);
/** A day, a moment, or Jira's rank ("0|i0000f:"): kept in an own field's value, since they say nothing about anyone. */
const KEPT_STRINGS = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$|^\d+\|[0-9a-z]+:[0-9a-z]*$/i;

const HTML_KEYS = new Set(["System.Description", "Microsoft.VSTS.TCM.ReproSteps"]);
const TEXT_KEYS = new Set(["summary", "goal", "comment", "System.Title", "description"]);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SPRINT_STATES = new Set(["active", "closed", "future"]);
const BOARD_TYPES = new Set(["scrum", "kanban", "simple"]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces whole words, and doesn't treat the end of a URL-encoded name as a word boundary. */
const wholeWord = (text: string) => new RegExp(`(?<![\\w%])${escapeRegExp(text)}(?![\\w])`, "g");

export interface Scrubber {
  /** Scrubs a whole recording. Two passes, so a name seen late still gets replaced in earlier strings. */
  scrub<T>(value: T): T;
  /** What would still be a leak in this text, as labels. Never the values themselves. */
  findLeaks(text: string): string[];
}

export function createScrubber(options: ScrubOptions): Scrubber {
  const replacements = options.replacements
    .flatMap(({ from, to }) => [
      { from, to },
      { from: encodeURIComponent(from), to: encodeURIComponent(to) },
    ])
    .filter(({ from, to }) => from !== "" && from !== to)
    .sort((a, b) => b.from.length - a.from.length);

  /** Real identifiers to their aliases, per kind. */
  const accounts = new Map<string, number>();
  const names = new Map<string, string>();
  const emails = new Map<string, string>();
  const labels = new Map<string, string>();
  /** A custom field by its real id or reference name, to its number; and each field's values, to theirs. */
  const fieldNumbers = new Map<string, number>();
  const optionNumbers = new Map<string, Map<string, number>>();

  const personNumber = (key: string) => {
    let number = accounts.get(key);
    if (number === undefined) {
      number = accounts.size + 1;
      accounts.set(key, number);
    }
    return number;
  };

  const aliasEmail = (email: string) => {
    const lower = email.toLowerCase();
    if (lower.endsWith(`@${EXAMPLE_DOMAIN}`)) return lower;
    let alias = emails.get(lower);
    if (!alias) {
      alias = `person${personNumber(lower)}@${EXAMPLE_DOMAIN}`;
      emails.set(lower, alias);
    }
    return alias;
  };

  function scrubString(value: string): string {
    let out = value
      .replace(EMAIL, (email) => aliasEmail(email))
      .replace(/[a-z0-9-]+\.atlassian\.net/gi, "example.atlassian.net")
      .replace(/(api\.atlassian\.com\/ex\/jira\/)[0-9a-f-]{36}/gi, "$100000000-0000-0000-0000-000000000000");
    // Longest first, so "Ann Lee" isn't half replaced by "Ann".
    for (const [name, alias] of [...names].sort((a, b) => b[0].length - a[0].length)) {
      out = out.replace(wholeWord(name), alias);
    }
    for (const { from, to } of replacements) out = out.replace(wholeWord(from), to);
    for (const { value: secret } of options.secrets) {
      if (secret) out = out.replaceAll(secret, "scrubbed-secret");
    }
    return out;
  }

  /** A Jira user or an Azure DevOps identity. Only what the mapping reads survives. */
  function scrubPerson(person: Record<string, unknown>): Record<string, unknown> {
    const key = String(person.emailAddress ?? person.uniqueName ?? person.accountId ?? person.descriptor ?? "unknown").toLowerCase();
    const number = personNumber(key);
    const displayName = `Person ${number}`;
    if (typeof person.displayName === "string" && person.displayName) names.set(person.displayName, displayName);

    const out: Record<string, unknown> = { displayName };
    if ("accountId" in person) out.accountId = `account-${number}`;
    if (typeof person.emailAddress === "string") {
      emails.set(person.emailAddress.toLowerCase(), `person${number}@${EXAMPLE_DOMAIN}`);
      out.emailAddress = `person${number}@${EXAMPLE_DOMAIN}`;
    }
    if (typeof person.uniqueName === "string") {
      if (person.uniqueName.includes("@")) {
        emails.set(person.uniqueName.toLowerCase(), `person${number}@${EXAMPLE_DOMAIN}`);
        out.uniqueName = `person${number}@${EXAMPLE_DOMAIN}`;
      } else {
        out.uniqueName = `EXAMPLE\\person${number}`;
      }
    }
    return out;
  }

  /** Keeps the document's structure and formatting, and replaces all its words and targets. */
  function scrubAdf(node: unknown): unknown {
    if (Array.isArray(node)) return node.map(scrubAdf);
    if (!isObject(node)) return node;
    const out: Record<string, unknown> = {};
    if (typeof node.type === "string") out.type = node.type;
    if (typeof node.version === "number") out.version = node.version;
    if (typeof node.text === "string") out.text = PLACEHOLDER_TEXT;
    if (isObject(node.attrs)) {
      const attrs: Record<string, unknown> = {};
      for (const key of ["level", "order", "language", "state"]) {
        if (key in node.attrs) attrs[key] = node.attrs[key];
      }
      if ("href" in node.attrs || "url" in node.attrs) {
        attrs[("href" in node.attrs ? "href" : "url")] = PLACEHOLDER_URL;
      }
      if (node.type === "mention") attrs.text = "@Someone";
      if (Object.keys(attrs).length > 0) out.attrs = attrs;
    }
    if (Array.isArray(node.marks)) out.marks = node.marks.map(scrubAdf);
    if (Array.isArray(node.content)) out.content = node.content.map(scrubAdf);
    return out;
  }

  /**
   * Keeps which tags there are, and replaces everything else: all text, wherever it sits,
   * and every attribute except the ones the conversion reads, which lose their values.
   */
  function scrubHtml(html: string): string {
    return html
      .split(/(<[^>]*>)/)
      .map((part) => {
        if (!part.startsWith("<")) return part.trim() ? PLACEHOLDER_TEXT : part;
        const tag = part.match(/^<(\/?)([A-Za-z][A-Za-z0-9]*)/);
        if (!tag) return "";
        const attributes = [
          /\bhref=/.test(part) ? ` href="${PLACEHOLDER_URL}"` : "",
          /\bsrc=/.test(part) ? ` src="${PLACEHOLDER_URL}"` : "",
          /\bdata-vss-mention=/.test(part) ? ' data-vss-mention=""' : "",
        ].join("");
        return `<${tag[1]}${tag[2]}${attributes}>`;
      })
      .join("");
  }

  const aliasLabel = (label: string) => {
    let alias = labels.get(label);
    if (!alias) {
      alias = `label-${labels.size + 1}`;
      labels.set(label, alias);
    }
    return alias;
  };

  const isPerson = (value: Record<string, unknown>) => "accountId" in value || "uniqueName" in value || "descriptor" in value;
  const isAdfDoc = (value: Record<string, unknown>) => value.type === "doc" && Array.isArray(value.content);
  const isAdoFields = (value: Record<string, unknown>) => "System.TeamProject" in value || "System.WorkItemType" in value;
  const isProject = (value: Record<string, unknown>) =>
    "projectKey" in value || "projectTypeKey" in value || "issueTypes" in value || value.type === "project";
  const isSprint = (value: Record<string, unknown>) =>
    "originBoardId" in value || "boardId" in value || (typeof value.state === "string" && SPRINT_STATES.has(value.state.toLowerCase()) && typeof value.id === "number");
  const isBoard = (value: Record<string, unknown>) =>
    "columnConfig" in value || (typeof value.type === "string" && BOARD_TYPES.has(value.type));

  const fieldNumber = (id: string) => {
    let number = fieldNumbers.get(id);
    if (number === undefined) {
      number = fieldNumbers.size + 1;
      fieldNumbers.set(id, number);
    }
    return number;
  };
  /** Azure DevOps' own fields keep their names, and a board's column fields too (WEF_, kept on the items); one an organization added gets a stand-in. */
  const isOwnAdoField = (reference: string) => /^(System|Microsoft)\./.test(reference) || reference.startsWith("WEF_");
  const adoReference = (reference: string) => (isOwnAdoField(reference) ? reference : `Custom.Field${fieldNumber(reference)}`);

  /** A value a field offers, as "Option N" of that field: a string as a string, an object's value and name, a person as any person. */
  const aliasOption = (field: string, option: unknown): unknown => {
    if (typeof option === "number") return option;
    if (isObject(option) && isPerson(option)) return scrubPerson(option);
    const shown = typeof option === "string" ? option : isObject(option) ? String(option.value ?? option.name ?? "") : "";
    const numbers = optionNumbers.get(field) ?? new Map<string, number>();
    optionNumbers.set(field, numbers);
    const number = numbers.get(shown) ?? numbers.size + 1;
    numbers.set(shown, number);
    if (typeof option === "string") return `Option ${number}`;
    if (!isObject(option)) return option;
    const out: Record<string, unknown> = {};
    if ("id" in option) out.id = option.id;
    if ("value" in option) out.value = `Option ${number}`;
    if ("name" in option) out.name = `Option ${number}`;
    return out;
  };

  /** Kept of a field's own description besides its id, name and values. Help texts, default values and addresses go. */
  const FIELD_KEYS = new Set(["fieldId", "key", "required", "schema", "operations", "hasDefaultValue", "type", "readOnly", "isIdentity", "isPicklist", "isPicklistSuggested", "usage", "isDeleted", "alwaysRequired"]);
  const isJiraIssue = (value: Record<string, unknown>) => typeof value.key === "string" && isObject(value.fields) && !isAdoFields(value.fields);
  const isJiraFieldMeta = (value: Record<string, unknown>) => typeof value.fieldId === "string" && isObject(value.schema);
  const isAdoFieldMeta = (value: Record<string, unknown>) =>
    typeof value.referenceName === "string" && ("alwaysRequired" in value || "isIdentity" in value || "usage" in value);

  /** A field's description: Jira's on a create screen, or Azure DevOps' in a field list. */
  function scrubFieldMeta(value: Record<string, unknown>): Record<string, unknown> {
    const jira = isJiraFieldMeta(value);
    const id = String(jira ? value.fieldId : value.referenceName);
    const custom = jira ? isObject(value.schema) && typeof value.schema.custom === "string" : !isOwnAdoField(id);
    const out: Record<string, unknown> = {};
    for (const [field, entry] of Object.entries(value)) if (FIELD_KEYS.has(field)) out[field] = entry;
    if (!jira) out.referenceName = adoReference(id);
    if (typeof value.name === "string") out.name = custom ? `Field ${fieldNumber(id)}` : value.name;
    if (Array.isArray(value.allowedValues)) out.allowedValues = value.allowedValues.map((option) => aliasOption(id, option));
    return out;
  }

  /**
   * A value of a project's own field on an item (PLAN.md M35): an option by the stand-in its
   * field's list gave it, a person as any person, a document's structure, and dates, numbers and
   * Jira's ranks as they are. Any other text is placeholder text.
   */
  function scrubOwnValue(field: string, value: unknown): unknown {
    if (value === null || typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "string") {
      if (KEPT_STRINGS.test(value)) return value;
      const option = optionNumbers.get(field)?.get(value);
      return option !== undefined ? `Option ${option}` : value.trim() ? PLACEHOLDER_TEXT : value;
    }
    if (Array.isArray(value)) return value.map((one) => scrubOwnValue(field, one));
    if (!isObject(value)) return value;
    if (isPerson(value)) return scrubPerson(value);
    if (isAdfDoc(value)) return scrubAdf(value);
    if (isSprint(value)) return walk(value);
    if (typeof value.value === "string" || (typeof value.name === "string" && "id" in value)) {
      const out = aliasOption(field, value) as Record<string, unknown>;
      // A cascading select's second level.
      if (isObject(value.child)) out.child = aliasOption(`${field} child`, value.child);
      return out;
    }
    return walk(value);
  }

  /** A Jira issue's fields: its own fields' values by scrubOwnValue, the rest as anywhere. */
  function scrubJiraIssueFields(fields: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [field, entry] of Object.entries(fields)) {
      if (DROP_KEYS.has(field)) continue;
      out[field] = JIRA_OWN_FIELD.test(field) || JIRA_OWN_SYSTEM_FIELDS.has(field) ? scrubOwnValue(field, entry) : walk(entry, field);
    }
    return out;
  }

  function walk(value: unknown, key?: string): unknown {
    if (Array.isArray(value)) return value.map((entry) => walk(entry, key));
    if (typeof value === "string") {
      if (key && HTML_KEYS.has(key)) return scrubHtml(value);
      if (key && TEXT_KEYS.has(key)) return value.trim() ? PLACEHOLDER_TEXT : value;
      if (key === "labels") return aliasLabel(value);
      if (key === "System.Tags") return value.split(";").map((tag) => aliasLabel(tag.trim())).join("; ");
      return scrubString(value);
    }
    if (!isObject(value)) return value;
    if (isPerson(value)) return scrubPerson(value);
    if (isAdfDoc(value)) return scrubAdf(value);
    if (isJiraFieldMeta(value) || isAdoFieldMeta(value)) return scrubFieldMeta(value);

    // A link to something other than a work item points anywhere: an internal site, a file name.
    if (typeof value.rel === "string" && typeof value.url === "string" && !/\/workItems\/\d+$/i.test(value.url)) {
      const attributes = isObject(value.attributes) && value.attributes.comment ? { attributes: { comment: PLACEHOLDER_TEXT } } : {};
      return { rel: value.rel, url: PLACEHOLDER_URL, ...attributes };
    }

    const adoFields = isAdoFields(value);
    const out: Record<string, unknown> = {};
    for (const [field, entry] of Object.entries(value)) {
      if (DROP_KEYS.has(field)) continue;
      // An organization's own field keeps its value's shape under its stand-in name (PLAN.md M35); Azure DevOps' others stay out.
      if (adoFields && !ADO_FIELDS.has(field) && !field.startsWith("WEF_")) {
        if (!isOwnAdoField(field)) out[adoReference(field)] = scrubOwnValue(field, entry);
        continue;
      }
      out[scrubString(field)] = field === "fields" && isJiraIssue(value) && isObject(entry) ? scrubJiraIssueFields(entry) : walk(entry, field);
    }

    // Names that come from people rather than from the tool's vocabulary.
    if (key === "project" || key === "location" || isProject(value)) {
      for (const field of ["name", "displayName", "projectName"]) {
        if (field in out) out[field] = "Project";
      }
    } else if (isSprint(value)) {
      if ("name" in out) out.name = `Sprint ${String(value.id)}`;
    } else if (isBoard(value) && "name" in out) {
      out.name = `Board ${String(value.id)}`;
    } else if (key === "tagStyle" && typeof value.name === "string") {
      // A board's tag color names a tag: the same alias as the tag on the items.
      out.name = aliasLabel(value.name);
    } else if (key === "fill") {
      // A card rule's name and filter are someone's words, and the filter names tags and values.
      if ("name" in out) out.name = PLACEHOLDER_TEXT;
      if ("filter" in out) out.filter = PLACEHOLDER_TEXT;
    }
    return out;
  }

  return {
    scrub<T>(value: T): T {
      walk(value); // Collects people and emails, so the real pass knows them all.
      return walk(value) as T;
    },

    findLeaks(text: string): string[] {
      const leaks = new Set<string>();
      for (const { label, value } of options.secrets) {
        if (value && text.includes(value)) leaks.add(label);
      }
      for (const email of text.match(EMAIL) ?? []) {
        if (!email.toLowerCase().endsWith(`@${EXAMPLE_DOMAIN}`)) leaks.add("an email address");
      }
      for (const name of names.keys()) {
        if (wholeWord(name).test(text)) leaks.add("a person's name");
      }
      for (const { from } of replacements) {
        if (wholeWord(from).test(text)) leaks.add("a project, team or organization name");
      }
      // A reference name an organization chose: "Custom.Acme". A plain name could be any word, so only these are looked for.
      for (const reference of fieldNumbers.keys()) {
        if (reference.includes(".") && wholeWord(reference).test(text)) leaks.add("a field's own name");
      }
      if (/[a-z0-9-]+\.atlassian\.net/gi.test(text.replaceAll("example.atlassian.net", ""))) leaks.add("the Jira site address");
      return [...leaks];
    },
  };
}
