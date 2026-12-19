/**
 * A terminal's screen, read by the chat agent once for each yes (PLAN.md M33, "A terminal's
 * screen, read once for each yes"; CLAUDE.md, hard rules 7, 8 and 9). The agent's port asks
 * (`ask`) and then waits (`wait`), a minute at a time, through the functions the api hands it:
 * it never reaches this file. The window answers on the public port: Allow this once reads that
 * terminal's screen as sluis keeps it, with the secrets' values blanked out (life.ts,
 * `readScreen`), and hands the text to the waiting call; Don't allow, five minutes without an
 * answer, or a stopped conversation hands it a note. The next read asks again.
 *
 * In memory only: a read is forgotten ten minutes after it was answered, and what was read
 * goes nowhere else from here than to the call that waits for it.
 */
import { framedScreen, TERMINAL_READ_LINES, TERMINAL_READ_NOTES, TERMINAL_READ_WAIT_MS, terminalName, type TerminalRead, type TerminalReadAnswer, type TerminalReadRequest, type TerminalReadStatus, terminalsOn } from "@planner/core";
import { newId } from "../ids";
import type { Terminals } from "./life";
import { TERMINALS_OFF } from "./life";

/** At most this many reads wait at once: a conversation asks one at a time. */
const WAITING_MOST = 3;
/** How long an answered read is kept, for its card. */
const KEPT_MS = 10 * 60_000;

export type ReadRefused = { error: string; status: 404 | 409 };

export interface TerminalReads {
  /** The agent's side: a read that waits for my click, with its answer while it waits. */
  ask(request: TerminalReadRequest): Promise<TerminalReadAnswer | ReadRefused>;
  /** The agent's side: its answer, once I answered it or it stopped waiting, else after `ms` with the read still waiting. */
  wait(id: string, ms: number, signal?: AbortSignal): Promise<TerminalReadAnswer | ReadRefused>;
  /** The agent's side: the conversation was stopped while it waited. */
  cancel(id: string): void;
  /** The window's side: the reads waiting, and those answered lately. */
  list(): TerminalRead[];
  allow(id: string): Promise<TerminalRead | ReadRefused>;
  decline(id: string): TerminalRead | ReadRefused;
  close(): void;
}

interface ReadsDeps {
  life: Pick<Terminals, "list" | "readScreen">;
  values: () => Parameters<typeof terminalsOn>[0];
  now?: () => Date;
  waitMs?: number;
  /** Told when a read starts waiting or is answered, so a window shows it at once. */
  changed?: () => void;
}

interface Kept {
  view: TerminalRead;
  answer?: TerminalReadAnswer;
  settled: Promise<void>;
  settle: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

const NOT_THERE: ReadRefused = { error: "There's no such read of a terminal: it was answered more than ten minutes ago, or sluis started again since.", status: 404 };

const notWaiting = (status: TerminalReadStatus): string =>
  status === "allowed" ? "That read was allowed already." : status === "declined" ? "That read was declined already." : status === "unanswered" ? "That read waited five minutes without an answer, so it was let go: nothing was read." : "That conversation was stopped, so nothing was read.";

export function createTerminalReads(deps: ReadsDeps): TerminalReads {
  const now = deps.now ?? (() => new Date());
  const waitMs = deps.waitMs ?? TERMINAL_READ_WAIT_MS;
  const reads = new Map<string, Kept>();

  const forget = () => {
    const before = now().getTime() - KEPT_MS;
    for (const [id, kept] of reads) if (kept.view.decidedAt && Date.parse(kept.view.decidedAt) < before) reads.delete(id);
  };

  const waitingAnswer = (kept: Kept): TerminalReadAnswer => ({
    id: kept.view.id,
    status: "waiting",
    terminal: kept.view.terminal.name,
    note: "Waiting for the person to allow it or not.",
  });

  /** Ends the wait with how it went. Allowed, the screen comes with it. */
  const settle = (kept: Kept, status: TerminalReadStatus, answer: TerminalReadAnswer) => {
    if (kept.timer) clearTimeout(kept.timer);
    kept.view = { ...kept.view, status, decidedAt: kept.view.decidedAt ?? now().toISOString() };
    kept.answer = answer;
    kept.settle();
    deps.changed?.();
  };
  const settleWith = (kept: Kept, status: Exclude<TerminalReadStatus, "waiting" | "allowed">) =>
    settle(kept, status, { id: kept.view.id, status, terminal: kept.view.terminal.name, note: TERMINAL_READ_NOTES[status] });

  return {
    ask: async (request) => {
      forget();
      if (!terminalsOn(deps.values())) return { error: TERMINALS_OFF, status: 409 };
      const terminal = (await deps.life.list()).find((one) => one.id === request.terminal.trim());
      if (!terminal || terminal.state === "gone") return { error: `There's no terminal ${request.terminal} on the list. read_settings lists them, under Terminals, by their ids.`, status: 404 };
      if ([...reads.values()].filter((kept) => kept.view.status === "waiting").length >= WAITING_MOST) return { error: "Other reads of a terminal are still waiting for the person: wait for their answer first.", status: 409 };
      let settled: () => void = () => undefined;
      const asked = now();
      const kept: Kept = {
        view: {
          id: newId("read", asked),
          ...(request.call ? { call: request.call } : {}),
          terminal: { id: terminal.id, name: terminalName(terminal), kind: terminal.kind, context: terminal.context, startedAt: terminal.startedAt, state: terminal.state },
          lines: request.lines ?? TERMINAL_READ_LINES,
          status: "waiting",
          askedAt: asked.toISOString(),
          until: new Date(asked.getTime() + waitMs).toISOString(),
        },
        settled: new Promise<void>((resolve) => (settled = resolve)),
        settle: () => settled(),
      };
      kept.timer = setTimeout(() => {
        if (kept.view.status === "waiting") settleWith(kept, "unanswered");
      }, waitMs);
      kept.timer.unref?.();
      reads.set(kept.view.id, kept);
      deps.changed?.();
      return waitingAnswer(kept);
    },

    wait: async (id, ms, signal) => {
      const kept = reads.get(id);
      if (!kept) return NOT_THERE;
      if (!kept.answer) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let onAbort: (() => void) | undefined;
        await Promise.race([
          kept.settled,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, ms);
            onAbort = resolve;
            signal?.addEventListener("abort", onAbort, { once: true });
          }),
        ]);
        clearTimeout(timer);
        if (onAbort) signal?.removeEventListener("abort", onAbort);
      }
      return kept.answer ?? waitingAnswer(kept);
    },

    cancel: (id) => {
      const kept = reads.get(id);
      if (kept?.view.status === "waiting") settleWith(kept, "stopped");
    },

    list: () => {
      forget();
      return [...reads.values()].map((kept) => kept.view);
    },

    allow: async (id) => {
      const kept = reads.get(id);
      if (!kept) return NOT_THERE;
      if (kept.view.status !== "waiting") return { error: notWaiting(kept.view.status), status: 409 };
      // Taken at once, so a second Allow, Don't allow or the five minutes can't come in between.
      kept.view = { ...kept.view, status: "allowed", decidedAt: now().toISOString() };
      if (kept.timer) clearTimeout(kept.timer);
      const name = kept.view.terminal.name;
      let screen: Awaited<ReturnType<Terminals["readScreen"]>>;
      try {
        screen = await deps.life.readScreen(kept.view.terminal.id, kept.view.lines);
      } catch {
        screen = { cant: "sluis couldn't read its screen." };
      }
      if ("cant" in screen) {
        kept.view = { ...kept.view, said: screen.cant };
        settle(kept, "allowed", { id, status: "allowed", terminal: name, note: `Allowed, but nothing was read: ${screen.cant}` });
      } else {
        kept.view = { ...kept.view, read: { lines: screen.lines, blanked: screen.blanked } };
        settle(kept, "allowed", {
          id,
          status: "allowed",
          terminal: name,
          note: screen.lines === 0 ? "Allowed, this once: its screen is empty." : "Allowed, this once. To read it again later, ask again: the person is asked each time.",
          screen: framedScreen(name, screen.text),
          lines: screen.lines,
          blanked: screen.blanked,
        });
      }
      return kept.view;
    },

    decline: (id) => {
      const kept = reads.get(id);
      if (!kept) return NOT_THERE;
      if (kept.view.status !== "waiting") return { error: notWaiting(kept.view.status), status: 409 };
      settleWith(kept, "declined");
      return kept.view;
    },

    close: () => {
      for (const kept of reads.values()) if (kept.view.status === "waiting") settleWith(kept, "stopped");
    },
  };
}
