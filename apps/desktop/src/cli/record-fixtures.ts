/**
 * `pnpm fixtures:record`: records real responses and writes
 * packages/connectors/fixtures/recorded/<tool>.json. `pnpm test` then checks the real shapes
 * against our schemas and mapping. It reads the tools connected on the settings page, with
 * their read tokens, from the data folder (data-folder.ts; stop sluis first): reads only.
 *
 * Look through the files before committing them. The scrubber replaces emails, names,
 * titles, descriptions and tags, and refuses to write a file its leak check flags,
 * but only you know which other words in there are sensitive.
 */
import { errorText } from "@planner/core";
import { fixturePath, liveConfig, readerEnvSchema, recordAdo, recordJira, type FetchLike, type ReadyConnection } from "@planner/connectors";
import { readToolAccess, safeErrorText } from "@planner/db";
import { openDataFolder } from "./data-folder";

async function main(): Promise<boolean> {
  const env = readerEnvSchema.parse(process.env);
  if (env.CONNECTORS_MODE !== "live") {
    console.error("CONNECTORS_MODE is set to fixtures, so there's nothing real to record. Set CONNECTORS_MODE=live in .env.");
    return false;
  }
  const { db, keys, values, close } = await openDataFolder();
  let config;
  try {
    config = liveConfig(await readToolAccess(db, keys, values, "read"), env);
  } finally {
    await close();
  }
  for (const problem of config.problems) console.error(problem);
  const { connections } = config;
  const realFetch: FetchLike = (url, init) => fetch(url, init);
  const dir = fixturePath("recorded/");
  /** Records a connection's tool, where there's a recorder for it: none for GitHub yet. */
  const recorderOf = (connection: ReadyConnection): (() => Promise<boolean>) | undefined => {
    switch (connection.tool) {
      case "jira":
        return () => recordJira(connection, connection.mapping, realFetch, dir);
      case "azure-devops":
        return () => recordAdo(connection, connection.mapping, realFetch, dir);
      case "github":
        return undefined;
    }
  };
  const records = connections.flatMap((connection) => {
    const record = recorderOf(connection);
    return record ? [{ name: connection.title, record }] : [];
  });
  let ok = records.length > 0;
  for (const { name, record } of records) {
    console.log(`Recording ${name}...`);
    try {
      ok = (await record()) && ok;
    } catch (error) {
      console.error(`  ${errorText(error)}`);
      ok = false;
    }
  }
  return ok;
}

main().then(
  (ok) => {
    if (ok) console.log("Done. Look through the files before committing them, then run pnpm test.");
    else process.exitCode = 1;
  },
  (error: unknown) => {
    console.error(safeErrorText(error));
    process.exitCode = 1;
  },
);
