/**
 * How a link in a line of text looks, written once (PLAN.md section 15): the classes for a link,
 * or a button that reads as one, wherever a sentence of the app has one.
 */

/** In a hint's muted line: underlined, and the text's own colour under the mouse. */
export const HINT_LINK = "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** In what the agent did or proposed: it stands out from the muted line it's in. */
export const AGENT_LINK = "font-medium text-foreground underline underline-offset-2 hover:no-underline";
