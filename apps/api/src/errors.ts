/**
 * What the public port answers when a route throws (PLAN.md section 9). A refusal in words is
 * thrown as its own class from wherever it's found (the job queue, a cursor that no longer fits,
 * memories.jsonc, the skills folder, settings.jsonc, variables.jsonc, an MCP server, a terminal),
 * and answered here by one table: the class, and the status its answer gets. The body is the
 * refusal's own words. Anything else is the server's fault: logged, and a 500 that says no more.
 *
 * The public port only. The agent's port (internal.ts) answers its own way: what a file or a
 * folder says there is for the model to pass on ("Tell the person: …"), only on the routes that
 * catch it, and anything else thrown there is a 500 that says no more.
 */
import { MemoriesFileError, SkillsFolderError } from "@planner/core";
import { safeErrorText, StaleRequestError } from "@planner/db";
import { SettingsFileError, VariablesFileError } from "@planner/settings";
import { exceptionAttributes, log } from "@planner/telemetry";
import type { ErrorHandler } from "hono";
import { SyncUnavailableError } from "./jobs";
import { McpServersError } from "./mcp-servers/servers";
import { TerminalRefusal } from "./terminals/life";

type Status = 400 | 404 | 409 | 502 | 503;
interface Refusal {
  is: abstract new (...args: never[]) => Error;
  status: (error: Error) => Status;
}
const refusal = <E extends Error>(is: abstract new (...args: never[]) => E, status: (error: E) => Status): Refusal => ({ is, status: status as (error: Error) => Status });

const REFUSALS: readonly Refusal[] = [
  refusal(SyncUnavailableError, () => 503),
  refusal(StaleRequestError, () => 400),
  refusal(MemoriesFileError, () => 409),
  refusal(SkillsFolderError, () => 409),
  refusal(SettingsFileError, () => 409),
  refusal(VariablesFileError, () => 409),
  refusal(McpServersError, (error) => error.status),
  refusal(TerminalRefusal, (error) => error.status),
];

export const answerErrors: ErrorHandler = (error, c) => {
  const refused = REFUSALS.find(({ is }) => error instanceof is);
  if (refused) {
    // settings.jsonc's store says under which setting, where it knows: the page puts the words there.
    const fields = error instanceof SettingsFileError && Object.keys(error.fields).length > 0 ? { fields: error.fields } : {};
    return c.json({ error: error.message, ...fields }, refused.status(error));
  }
  const message = safeErrorText(error);
  log.error(`${c.req.method} ${c.req.path} failed: ${message}`, exceptionAttributes(error, message));
  return c.json({ error: "Something went wrong on the server. Check the api's logs." }, 500);
};
