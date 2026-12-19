/**
 * The backend's hold on one running terminal (PLAN.md M31, "One place for the clusters": the
 * terminals' part holds the stream of every running terminal, window or not, which is where a
 * bell and an end are seen). One stream to the container's TTY, the screen it draws
 * (screen.ts), and the windows that look at it: each gets the screen as it is and then what
 * comes, in order and without a gap. Two windows on one terminal get the same stream, and its
 * size is that of the window that was typed in last. A window says whether I'm looking at it:
 * a terminal that rings while its window is behind another one still wants me. What a program
 * asks of its terminal is answered once: by the window in front, and by the kept screen while
 * there's none, so a program that runs while I'm elsewhere isn't left waiting.
 *
 * What's typed goes to the container as it comes. Nothing here reads what a terminal shows for
 * anything but drawing it, and for the lines a read I allowed the agent takes (`lines`; PLAN.md
 * M33), which life.ts blanks the secrets out of first.
 */
import type { ContainerStream } from "@planner/clusters";
import { createScreen, DEFAULT_SIZE, sizeWithin, type ScreenSize } from "./screen";

/** A window that shows a terminal. */
interface TerminalWindow {
  /** The window's own name for itself, so it can say later whether I'm looking. */
  id?: string;
  /** Whether I'm looking at it now: it's in front and has the keyboard. Taken as yes when it doesn't say. */
  looking?: boolean;
  /** The screen as it is, to draw first. */
  screen(drawn: string, size: ScreenSize): void;
  /** What the container wrote since. */
  data(bytes: Buffer): void;
  /** The screen's size changed: another window was typed in. */
  size?(size: ScreenSize): void;
  /** The stream to the container is over. */
  over?(): void;
}

export interface Session {
  /** Settles when the stream to the container is open, or couldn't be opened. */
  opened: Promise<void>;
  /** Resolves when the stream is over, whatever ended it. */
  closed: Promise<void>;
  /** Writes sluis's own lines on the screen: they're never sent to the container. */
  say(lines: readonly string[]): void;
  /** The screen's lines as plain text (screen.ts): for a read I allowed the agent, and nothing else. */
  lines(): string[];
  /** A window starts showing it. Returns what ends that. */
  watch(window: TerminalWindow): () => void;
  /** A window says whether I'm looking at it. */
  looking(windowId: string, looking: boolean): void;
  /** Whether I'm looking at it in any window now. */
  watched(): boolean;
  /** What's typed, to the container. */
  type(data: Buffer): Promise<void>;
  /** The size of the window that's typed in. */
  resize(size: ScreenSize): void;
  /** Lets go of the stream. The terminal runs on. */
  close(): void;
}

export interface SessionOptions {
  /** What the terminal wrote before this stream, as the cluster kept it: drawn first. */
  before?: string;
  onBell?: () => void;
  size?: ScreenSize;
}

/** The lines the cluster kept end with a line feed alone: a screen wants the carriage back too. */
const withReturns = (text: string) => text.replace(/\r?\n/g, "\r\n");

export function openSession(stream: ContainerStream, options: SessionOptions = {}): Session {
  const screen = createScreen(options.size ?? DEFAULT_SIZE);
  const windows = new Set<TerminalWindow>();
  let over = false;

  if (options.before) screen.write(withReturns(options.before));
  const inFront = () => [...windows].some((window) => window.looking);
  // After what was written before, so a bell in that isn't rung again and a question in it isn't answered again.
  screen.write("", () => {
    screen.onBell(() => options.onBell?.());
    screen.onAnswer((answer) => {
      if (over || inFront()) return;
      void stream.write(Buffer.from(answer, "utf8")).catch(() => undefined);
    });
  });

  const pass = (data: Buffer) => {
    screen.write(data);
    for (const window of windows) window.data(data);
  };
  stream.onOutput((_channel, data) => pass(data));

  const closed = stream.closed.then(
    () => undefined,
    () => undefined,
  );
  void closed.then(() => {
    over = true;
    for (const window of windows) window.over?.();
  });
  stream.opened.then(
    () => stream.resize(screen.size().columns, screen.size().rows),
    () => undefined,
  );

  return {
    opened: stream.opened,
    closed,
    say: (lines) => pass(Buffer.from(lines.map((line) => `${line}\r\n`).join(""))),
    lines: () => screen.lines(),

    watch: (window) => {
      // What comes while the screen takes in what's before it is kept for this window, and sent after the screen: nothing twice, nothing lost.
      const waiting: Buffer[] = [];
      let ready = false;
      let stopped = false;
      const held: TerminalWindow = {
        ...window,
        looking: window.looking ?? true,
        data: (bytes) => (ready ? window.data(bytes) : void waiting.push(bytes)),
      };
      windows.add(held);
      screen.write("", () => {
        if (stopped) return;
        window.screen(screen.drawn(), screen.size());
        for (const bytes of waiting) window.data(bytes);
        waiting.length = 0;
        ready = true;
        if (over) window.over?.();
      });
      return () => {
        stopped = true;
        windows.delete(held);
      };
    },
    looking: (windowId, looking) => {
      for (const window of windows) if (window.id === windowId) window.looking = looking;
    },
    watched: inFront,

    type: async (data) => {
      if (over) return;
      await stream.write(data);
    },
    resize: (wanted) => {
      const size = sizeWithin(wanted);
      const now = screen.size();
      if (size.columns === now.columns && size.rows === now.rows) return;
      screen.resize(size);
      stream.resize(size.columns, size.rows);
      for (const window of windows) window.size?.(size);
    },
    close: () => {
      stream.close();
      // Once what's queued is taken in: the screen is of no use after.
      screen.write("", () => screen.dispose());
    },
  };
}
