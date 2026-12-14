/**
 * xterm.js's own writer of a screen as text (its serialize addon), passed on. In a file of
 * plain JavaScript on purpose, with its types beside it (screen-writer.d.ts): the addon's own
 * types are written against the browser's xterm.js, whose types bring every type of a web page
 * into a Node program, and with them another `fetch` than Node's. Nothing else is here.
 */
import serialize from "@xterm/addon-serialize";

export const ScreenWriter = serialize.SerializeAddon;
