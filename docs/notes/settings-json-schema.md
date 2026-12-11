# settings.json's schema: what an editor does with it

Verified 2026-12-11 against the source of Microsoft's JSON language service, which VS Code and
most editors' JSON support run (`vscode-json-languageservice`, MIT):

- <https://github.com/microsoft/vscode-json-languageservice/blob/main/src/parser/jsonParser.ts>
- <https://github.com/microsoft/vscode-json-languageservice/blob/main/src/services/jsonCompletion.ts>

It's not a dependency of sluis: `packages/core/src/settings-schema.ts` only writes a schema that
this service reads. The words below are the service's own, beyond draft-07; an editor that
doesn't know them ignores them.

## A message of our own under a value that fails `pattern`

`_validateStringNode` in `jsonParser.ts` takes the message from the schema:

```ts
message: schema.patternErrorMessage || schema.errorMessage || l10n.t('String does not match the pattern of "{0}".', schema.pattern)
```

So a setting that names a secret has `patternErrorMessage`: a token typed there is underlined
with "Name a secret from Settings, under Secrets, as ${secret:name}…", not with the pattern.

## A deprecated id

The same file reads `deprecationMessage` (and falls back to "Value is deprecated" when only
`deprecated: true` is there). A setting's earlier id has both.

## Offering `${secret:name}`: `defaultSnippets`

`addDefaultValueCompletions` in `jsonCompletion.ts` turns each entry of `defaultSnippets` into a
completion. Its `body` goes through `getInsertTextForSnippetValue`:

```ts
const replacer = (value: any) => {
    if (typeof value === 'string') {
        if (value[0] === '^') {
            return value.substr(1);
        }
    }
    return JSON.stringify(value);
};
```

- A plain string body is put through `JSON.stringify`: quotes are added and every backslash is
  doubled, so a `\$` meant to keep a dollar sign literal stops working.
- A body that starts with `^` is put in as written, without the `^`: it has to carry its own
  quotes, and `\$` in it is a dollar sign that isn't a snippet variable.

The body for a secret's name is therefore the text `^"\${secret:${1:name}}"` (in the schema file:
`"^\"\\${secret:${1:name}}\""`), which puts in `"${secret:name}"` with `name` selected.

- Give the entry a `label`: without one the label is made from the body, `^` included.
- `bodyText` is the other way to say it: raw snippet text, used only when there's no `body`.

## What can't be offered

The names of the secrets that are saved: they're in the database, and the schema is the same
file for everyone. The Settings page lists them, each with the `${secret:…}` a setting names it by.
