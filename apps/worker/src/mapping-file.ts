/**
 * Brings an earlier installation's mapping.yaml along (core's mapping.ts): the mapping is on the
 * settings page now, and a file that MAPPING_CONFIG still names is saved there once, when no
 * mapping is saved yet. After that the file isn't read, and what the page says counts. The worker
 * does this at its start, and the desktop app with the same function for a mapping.yaml in its
 * data folder; the api hears of it as of any change of the settings.
 */
import { existsSync } from "node:fs";
import { loadMapping } from "@planner/connectors";
import { SETTINGS_MAPPING } from "@planner/core";
import { importMapping, notifyEvent, safeErrorText, type Db } from "@planner/db";
import { log } from "@planner/telemetry";

/** Never throws: a file that can't be read or isn't a mapping is said and left, and the page has the mapping to fill in. */
export async function bringMappingFile(db: Db, file: string | undefined, now: Date = new Date()): Promise<boolean> {
  if (!file?.trim() || !existsSync(file)) return false;
  try {
    const taken = await importMapping(db, loadMapping(file), now);
    if (!taken) return false;
    log.info(`The mapping in ${file} was saved to ${SETTINGS_MAPPING}, where it's changed from now on. The file isn't read again and can go.`);
    await notifyEvent(db, { type: "settings.changed" }).catch(() => undefined);
    return true;
  } catch (error) {
    log.warn(`Couldn't bring the mapping in ${file} along: ${safeErrorText(error)} Fill it in on ${SETTINGS_MAPPING} instead.`);
    return false;
  }
}
