/**
 * A terminal's screen as the backend keeps it while sluis runs (PLAN.md M31, "A start, in the
 * order that held on Minikube": attaching again shows nothing of before, so sluis keeps the
 * screen itself). xterm.js without a window takes in what the container writes; a window that
 * opens the terminal gets the screen written out as text a terminal can draw, and goes on from
 * there. It also hears the bell, and has the answer to what a program asks of its terminal
 * (where the cursor is, what it can do), which session.ts sends while no window is in front.
 *
 * In memory only, and at most the screen with the lines that scrolled off it: nothing a
 * terminal shows goes to the database, the log or the telemetry. Its lines as plain text
 * (`lines`) go to the chat agent only for a read I allowed, with the secrets blanked out first
 * (life.ts, reads.ts; PLAN.md M33).
 */
import headless from "@xterm/headless";
import { ScreenWriter } from "./screen-writer.js";

/** The lines kept above the screen, for scrolling back in a window that opens it later. */
const LINES_KEPT = 2000;

export interface ScreenSize {
  columns: number;
  rows: number;
}

export interface Screen {
  /** Takes in what the container wrote. `taken` runs once it's on the screen, after everything written before it. */
  write(data: Uint8Array | string, taken?: () => void): void;
  /** The screen now, as text that draws it: colours, the cursor's place and the lines above. Only what was taken in. */
  drawn(): string;
  /** Its lines as plain text, the lines above first, a line that wrapped joined again (PLAN.md M33: what the agent reads, once I allow it). */
  lines(): string[];
  size(): ScreenSize;
  resize(size: ScreenSize): void;
  onBell(listener: () => void): void;
  /** What this terminal answers to a program that asked it something, as the bytes a terminal sends. */
  onAnswer(listener: (answer: string) => void): void;
  dispose(): void;
}

export const DEFAULT_SIZE: ScreenSize = { columns: 80, rows: 24 };
/** What a size is held to: a window can't ask for a screen that takes all the memory there is. */
export const sizeWithin = (size: ScreenSize): ScreenSize => ({ columns: Math.min(500, Math.max(2, Math.round(size.columns))), rows: Math.min(300, Math.max(1, Math.round(size.rows))) });

export function createScreen(size: ScreenSize = DEFAULT_SIZE): Screen {
  const terminal = new headless.Terminal({ cols: size.columns, rows: size.rows, scrollback: LINES_KEPT, allowProposedApi: true });
  const writer = new ScreenWriter();
  terminal.loadAddon(writer);
  return {
    write: (data, taken) => terminal.write(data, taken),
    drawn: () => writer.serialize(),
    lines: () => {
      const buffer = terminal.buffer.active;
      const lines: string[] = [];
      for (let index = 0; index < buffer.length; index += 1) {
        const line = buffer.getLine(index);
        if (!line) continue;
        // A row the next one continues keeps its spaces at the end: they're part of the line.
        const text = line.translateToString(!buffer.getLine(index + 1)?.isWrapped);
        if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
        else lines.push(text);
      }
      return lines;
    },
    size: () => ({ columns: terminal.cols, rows: terminal.rows }),
    resize: (next) => {
      const { columns, rows } = sizeWithin(next);
      if (columns !== terminal.cols || rows !== terminal.rows) terminal.resize(columns, rows);
    },
    onBell: (listener) => void terminal.onBell(listener),
    // Nothing is typed into a terminal without a window, so all it sends is its own answers.
    onAnswer: (listener) => void terminal.onData(listener),
    dispose: () => terminal.dispose(),
  };
}
