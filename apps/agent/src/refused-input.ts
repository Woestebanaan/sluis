/**
 * A tool call whose input was refused, said so the model can fix it (PLAN.md section 14,
 * "Tools"). The chat's own words for it leave out which field was wrong ("Validation failed:
 * Invalid option: expected one of …") and then repeat every argument back, so with 19 fields in
 * a call the model sent the same mistake three times running (docs/notes/agent-evals.md,
 * 2026-12-05). This names the field, and says what to do next.
 *
 * It only rewords what the model reads: the call still didn't run, and nothing is repaired here.
 */
import type { ChatMiddleware } from "@tanstack/ai";

interface Issue {
  message?: unknown;
  path?: unknown;
}

/** The fields at fault, at most this many: one fix at a time is what a model manages. */
const ISSUES_SAID = 4;

/** A path as a model wrote the field: query.around.depth, ops[0].fields.state. */
function fieldOf(path: unknown): string {
  if (!Array.isArray(path)) return "";
  return path.reduce<string>((said, part) => (/^\d+$/.test(String(part)) ? `${said}[${String(part)}]` : said ? `${said}.${String(part)}` : String(part)), "");
}

/** What was wrong with each field, or undefined when the error doesn't say which. */
export function refusedInput(tool: string, error: unknown): string | undefined {
  const issues = (error as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return undefined;
  const said = (issues as Issue[]).slice(0, ISSUES_SAID).map((issue) => {
    const field = fieldOf(issue.path);
    const message = typeof issue.message === "string" && issue.message ? issue.message : "isn't a value it takes";
    return field ? `${field}: ${message}` : message;
  });
  const more = issues.length > ISSUES_SAID ? `, and ${issues.length - ISSUES_SAID} more` : "";
  return `${tool} didn't run, because of its input. ${said.join("; ")}${more}. Fix that and call it again. A field that doesn't apply can be left out.`;
}

export function refusedInputInWords(): ChatMiddleware {
  return {
    name: "refused-input-in-words",
    onAfterToolCall: (_ctx, info) => {
      if (info.ok) return;
      const problem = refusedInput(info.toolName, info.error);
      return problem ? { type: "replaceResult", result: { error: problem } } : undefined;
    },
  };
}
