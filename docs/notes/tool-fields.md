# A tool's own fields: the catalog's calls (M35)

Which calls list a project's fields, with their types and the values a field takes, and what
they cost, for M35's catalog (`readCatalog()` and the table `tool_fields`). Checked 2026-12-18
against the tools' published references, not yet against a real site or organization: no token
was at hand on this machine. "Not seen yet" at the bottom says what a real one has to confirm.

Sources:

- Jira, platform API: <https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json>
  (its reference pages are drawn by script, so the spec is the readable copy). The operations:
  "Get fields", "Get create metadata issue types for a project", "Get create field metadata for a
  project and issue type id", "Get edit issue metadata", "Get custom field contexts" and "Get
  custom field options (context)".
- Azure DevOps 7.1:
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-types-field/list?view=azure-devops-rest-7.1>,
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/fields/list?view=azure-devops-rest-7.1>,
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/processes/lists/get?view=azure-devops-rest-7.1>.

## Jira

| Call | What it gives | Pages | Permission | Classic scope | Granular scopes |
|---|---|---|---|---|---|
| `GET /rest/api/3/field` | Every field the token's owner can see on the site: `id`, `key`, `name`, `custom`, `schema` (`type`, `items`, `system`, `custom`, `customId`), `searchable`, `orderable`, `navigable`, `clauseNames` | none: one answer | none ("can be accessed anonymously"); a field shows when it's used in a project the owner may browse | `read:jira-work` | `read:field:jira`, `read:avatar:jira`, `read:project-category:jira`, `read:project:jira`, `read:field-configuration:jira` |
| `GET /rest/api/3/issue/createmeta/{project}/issuetypes` | The project's issue types, with their ids | `startAt`, `maxResults` (50, at most 200) | *Create issues* in the project | `read:jira-work` | `read:issue-meta:jira`, `read:avatar:jira`, `read:field-configuration:jira` |
| `GET /rest/api/3/issue/createmeta/{project}/issuetypes/{typeId}` | The fields of that type's create screen: `fieldId`, `key`, `name`, `required`, `schema`, `allowedValues`, `hasDefaultValue`, `defaultValue`, `operations` (`set`, `add`, …), `autoCompleteUrl` | `startAt`, `maxResults` (50, at most 200), `total` | *Create issues* in the project | `read:jira-work` | the same |
| `GET /rest/api/3/issue/{key}/editmeta` | One issue's edit screen fields, the same shape with `allowedValues` | none | *Browse projects* and *Edit issues*, and the workflow step editable | `read:jira-work` | `read:issue-meta:jira`, `read:field-configuration:jira` |
| `GET /rest/api/3/field/{id}/context`, `…/context/{ctx}/option` | A custom field's contexts and options | `startAt`, `maxResults` | **Administer Jira** (or Edit workflow) | `manage:jira-configuration` | `read:field:jira`, `read:custom-field-contextual-configuration:jira`; `read:field.option:jira` |

- **The old `GET /rest/api/3/issue/createmeta`** (all projects and types at once, with
  `expand=projects.issuetypes.fields`) is deprecated in the spec, with a pointer to
  [CHANGE-1304](https://developer.atlassian.com/cloud/jira/platform/changelog/#CHANGE-1304). The
  two per-project calls above replace it.
- **Options come from createmeta**, as `allowedValues` on a field of a type's create screen. The
  options' own endpoints need an administrator, which a read token's owner usually isn't, so the
  catalog doesn't use them.
- **What createmeta can't see**: a field that's on no create screen of the type (only on its edit
  or view screen). `GET /field` still lists it, with its type, but without its options; editmeta
  would give them, one issue at a time. The catalog takes such a field from `GET /field` alone:
  its values show, and it can't be offered as a choice until its options are known.
- **The types a field has** (`schema.type`): the spec gives the property but no list. Its examples
  show `string`, `number`, `array` (with `items`: `string`, `option`, `user`, …), `option`,
  `user`, `priority`. From Jira's own field types, to confirm on a real site: `date`, `datetime`,
  `option-with-child` (a cascading select), `issuetype`, `project`, `status`, `version`,
  `component`, `any`. A custom field's kind is `schema.custom`, such as
  `com.atlassian.jira.plugin.system.customfieldtypes:multiselect` in the spec's example (with
  `type: array`, `items: option`).
- **A field's key** in `tool_fields` is its `id`: `customfield_10001` for a custom field, the
  system name (`summary`, `labels`) for the others, so `jira:customfield_10001` (choice 2).
- **Cost** at each full sync: one `GET /field` for the site, and per project one call for its types
  and one for each type's fields (a page holds 200 fields at most, so mostly one each). A project
  with 8 types is 9 calls. API token traffic falls under burst limits, not the points quota
  (`jira-read-api.md`, "Rate limits"), and `http.ts` already waits on a 429.
- **The token**: the read token's `read:jira-work` covers all but the options' endpoints, so the
  README's list needs nothing new. A scoped token with granular scopes only would need
  `read:issue-meta:jira` and `read:field-configuration:jira` for createmeta.

## Azure DevOps

| Call | What it gives | Pages | Scope |
|---|---|---|---|
| `GET {org}/{project}/_apis/wit/fields` | Every field (the project is optional; whether it then gives only the project's isn't stated): `referenceName`, `name`, `type`, `readOnly`, `isIdentity`, `isPicklist`, `isPicklistSuggested`, `picklistId`, `usage`, `canSortBy`, `isQueryable`, `isDeleted`, `supportedOperations` | not stated | `vso.work` (Work Items: Read) |
| `GET {org}/{project}/_apis/wit/workitemtypes/{type}/fields?$expand=allowedValues` | The fields of one type: `referenceName`, `name`, `alwaysRequired`, `defaultValue`, `helpText`, and with the expand `allowedValues` | not stated; one sample wraps the list as `{ count, value }` | `vso.work` |
| `GET {org}/_apis/work/processes/lists/{listId}` | A picklist: `items`, `type`, `isSuggested` ("whether items outside of suggested list are allowed") | none | `vso.work` |

- **`type`** is one of `string`, `integer`, `double`, `dateTime`, `boolean`, `plainText`, `html`,
  `treePath`, `history`, `guid`, `identity`, `picklistString`, `picklistInteger`, `picklistDouble`.
  It's on the fields list only, not on a type's fields, so the catalog takes both: what a type has
  from the second, its type and whether it's read only from the first, joined by `referenceName`.
- **Options** come as `allowedValues` on a type's fields with `$expand=allowedValues` (the docs
  write it lowercase, their samples `All`). The samples: Priority `["1","2","3","4"]`, Severity
  `["1 - Critical", …]`, State its states, and an identity field a list of people
  (`displayName`, `uniqueName`, …), not strings. Many fields have `[]`. Whether `allowedValues` is
  always the picklist's items isn't stated; the catalog takes `allowedValues` and leaves the
  picklist call out, and a suggested picklist (`isPicklistSuggested`) also takes a value of its
  own.
- **A field's key** is its `referenceName`, such as `Microsoft.VSTS.Common.ValueArea` or
  `Custom.Team`, so `ado:Custom.Team` (choice 2).
- **Cost** at each full sync: one fields list for the organization, and per project one call for
  each type. The production project's 19 types are 20 calls. The docs state no rate limits here;
  `ado-read-api.md` has what `http.ts` does on a 429.
- **The token**: Work Items: Read already, which the README asks for.

## What the catalog keeps, then

Per tool, project and type, each field with: its key, its name, its kind as sluis reads it (text,
long text, number, date, one of a list, several of a list, a person, a work item, a sprint, tags),
its options when the tool gives them, whether it may be written (Jira: `set` in `operations`;
Azure DevOps: not `readOnly`), and whether it's required. sluis's twelve fields stay out of it:
the mapping fills those (choice 1).

## Not seen yet

On a real site and organization, with `pnpm sync:check` once the catalog reads them:

- Jira's `schema.type` values beyond the spec's examples, and what createmeta gives for a team-managed
  project's fields.
- Whether a project-scoped Azure DevOps fields list holds only that project's fields.
- Whether `allowedValues` and a picklist's items are ever different.
- How long the 20 calls take for the production organization.
