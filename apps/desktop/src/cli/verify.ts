/**
 * `pnpm sync:verify`: the items per project and type in the tools and in the data folder's
 * database, side by side (PLAN.md milestone 2's "Done when"). It reads the tools with the read
 * tokens saved on the settings page, and changes nothing. Stop sluis first: one process has the
 * folder at a time.
 */
import { createReaders } from "@planner/connectors";
import { readToolAccess, safeErrorText } from "@planner/db";
import { compareCounts, printCounts } from "../../../worker/src/counts";
import { openDataFolder, type DataFolder } from "./data-folder";

let data: DataFolder | undefined;
try {
  data = await openDataFolder();
  const access = await readToolAccess(data.db, data.keys, data.values, "read");
  const { readers, problems } = createReaders(access, { CONNECTORS_MODE: process.env.CONNECTORS_MODE, SYNC_DONE_DAYS: process.env.SYNC_DONE_DAYS });
  for (const problem of problems) console.error(problem);
  if (readers.length === 0 || !printCounts(await compareCounts(data.db, readers))) process.exitCode = 1;
} catch (error) {
  console.error(safeErrorText(error));
  process.exitCode = 1;
} finally {
  await data?.close();
}
