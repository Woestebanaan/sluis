/**
 * The types of screen-writer.js, which says why they're written here: what sluis uses of
 * xterm.js's serialize addon, and no more.
 */
export class ScreenWriter {
  /** xterm.js calls this when the addon is loaded into a terminal. */
  activate(terminal: object): void;
  dispose(): void;
  /** The terminal's screen and the lines above it, as text that draws them again. */
  serialize(): string;
}
