/**
 * Ids for drafts, batches and applied changes. They sort in the order they were made,
 * which the drafts logic relies on to break ties within one timestamp.
 */
import { randomBytes } from "node:crypto";

let counter = 0;

export function newId(prefix: string, now: Date = new Date()): string {
  counter = (counter + 1) % 36 ** 4;
  const time = now.getTime().toString(36).padStart(9, "0");
  const sequence = counter.toString(36).padStart(4, "0");
  return `${prefix}_${time}${sequence}${randomBytes(4).toString("hex")}`;
}
