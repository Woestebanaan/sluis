# VS Code's settings editor, and where it keeps secrets

Read 2026-12-11 from VS Code's own documentation, for the Settings page (PLAN.md M28: "Do
research how vscode integrated the settings ui"). The words in quotes are the pages'. What sluis
takes from it is at the end.

## The editor over the file

<https://code.visualstudio.com/docs/configure/settings>

- **One list, in groups, with its contents beside it.** "Settings are represented in groups",
  walked through a tree beside the list, with a "Commonly Used" group first. The search box
  "filters the settings to only show those that match your criteria".
- **A changed setting has a bar, not a label.** "identify settings that you modified by the
  colored bar on the left of the setting".
- **A gear on each setting** opens a menu: reset the setting "to its default value", copy its
  ID, "Copy Setting as JSON" (the name and the value as a line for the file), and copy an
  address that opens it (`vscode://settings/<id>`).
- **Filters are typed in the search box**, each starting with `@`. `@modified`: "A setting shows
  up under this filter if its value differs from the default value, or if its value is
  explicitly set in the respective settings JSON file." Others: `@id:`, `@tag:`, `@ext:`,
  `@feature:`, `@lang:`, `@haspolicy`.
- **The file is one step away.** "Preferences: Open User Settings (JSON)" opens it as a tab. A
  setting the editor can't draw shows "an Edit in settings.json link". In the file there's
  "full IntelliSense with smart completions for settings and values and description hovers.
  Errors due to incorrect setting names or JSON formatting are also highlighted." While the file
  is broken the editor can't write it ("Unable to write settings").
- **Some settings count only from my own file.** For the ones that name a program to run
  (`git.path`, the terminal's), a folder's file is never believed: "The first time you open a
  workspace that defines any of these settings, VS Code will warn you and then always ignore
  the values after that."

A folder that isn't trusted (<https://code.visualstudio.com/docs/editing/workspaces/workspace-trust>):
"VS Code disables a set of workspace settings when running in Restricted Mode", and the trust
editor links to the "workspace settings that aren't being applied", shown in the settings editor
under `@tag:requireTrustedWorkspace`. That's what a held line is in sluis.

## How a setting's declaration becomes a control

<https://code.visualstudio.com/api/references/contribution-points> (`contributes.configuration`)

- "Entries of type `number`, `string`, `boolean` can be edited directly in the settings UI."
- An `enum` is a dropdown, `enumDescriptions` say what each choice means, `enumItemLabels` name
  them. A string with `"editPresentation": "multilineText"` gets a box of several lines.
- "Simple arrays of `number`, `string`, or `boolean` will be rendered as editable lists." Simple
  objects are grids of keys and values.
- Anything nested "won't be rendered in the settings UI and can only be modified by editing the
  JSON directly. Users will see a link to **Edit in settings.json**."
- `order` sorts, `deprecationMessage` hides a setting "unless it is configured by the user".

Its guidelines for a setting (<https://code.visualstudio.com/api/ux-guidelines/settings>): "Add
default values to each setting", "Add clear descriptions to each setting", "Link to setting IDs
when needing the user to configure specific settings".

## A secret is never a setting

- **Its own store.** An extension has five places to keep things
  (<https://code.visualstudio.com/api/extension-capabilities/common-capabilities>, "Data
  Storage"), and one is for secrets alone, `ExtensionContext.secrets`: "A global storage for
  secrets (or any information that is sensitive) that will be encrypted. These are not synced
  across machines." "For VS Code desktop, this leverages Electron's safeStorage API". Settings
  sync; secrets don't.
- **Its own menu.** Accounts have a menu apart from the gear's
  (<https://code.visualstudio.com/docs/configure/settings-sync>): "the **Manage** gear menu or
  the **Accounts** menu at the bottom of the Activity Bar".
- **A file that needs one names it.** Variables in VS Code's own files
  (<https://code.visualstudio.com/docs/reference/variables-reference>) are `${env:Name}`,
  `${config:Name}`, `${command:commandID}` and `${input:variableID}`; an input of type
  `promptString` "shows an input box to get a string from the user", with "**password**: set
  to true to input with a password prompt that will not show the typed value". In `mcp.json`
  (<https://code.visualstudio.com/docs/agents/reference/mcp-configuration>) a key is
  `"PERPLEXITY_API_KEY": "${input:perplexity-key}"` beside an input
  `{ "type": "promptString", "id": "perplexity-key", "password": true }`; the page says VS
  Code asks for the value when it's first needed and keeps it stored after that (as the page's
  summary gave it: that part wasn't read word for word). Word for word: "Don't commit tokens,
  passwords, or populated authentication headers. A personal configuration file is not a
  secret store."
- **Not found on these pages:** where a stored input is seen, replaced or removed afterwards.

## JSON with comments

<https://code.visualstudio.com/docs/languages/json>: "In addition to the default JSON mode
following the JSON specification, VS Code also has a **JSON with Comments** (jsonc) mode. This
mode is used for the VS Code configuration files such as `settings.json`, `tasks.json`, or
`launch.json`." Comments are `//` and `/* */`. "The mode also accepts trailing commas, but they
are discouraged and the editor will display a warning." Which files open in that mode, and what
that means for the name of sluis's file, is in `settings-json-schema.md`.

## What sluis takes from it

| VS Code | sluis |
|---|---|
| One list in groups, its contents beside it, a search box | The same, built from the one list of settings |
| The bar left of a changed setting; `@modified` | The same bar; the **Changed** filter |
| The gear: reset, copy ID, copy as JSON | The same, and **Show in settings.jsonc** |
| Open Settings (JSON), a command and a button in the editor's title | **Open settings.jsonc**, a command in the command menu alone (the page's button was taken off on 2026-12-12), in the computer's own editor: sluis has none |
| A folder's settings that aren't applied until it's trusted | A restricted line changed outside the app waits for a yes |
| `${input:id}` in the file, the value asked for where it's first needed, kept in a store of its own | `${secret:name}` in the file, the token given where the setting that names it is, saved in Secrets |
| Nowhere to see what's stored | **Secrets**: a side of the page of its own, with every secret, what uses it, and when it runs out |

Not taken: scopes (there's one file), an address per setting, sync and policies.
