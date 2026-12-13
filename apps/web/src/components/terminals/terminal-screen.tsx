/**
 * A terminal on the page (PLAN.md M31): xterm.js on what the backend sends. The backend holds
 * the stream to the container and keeps the screen; this draws the screen as it is when it
 * opens, then what comes, and sends what I type and the size of its place. Dark in both themes,
 * as a terminal is.
 *
 * What a container writes is drawn and no more: nothing of it is put on my clipboard, and a
 * link in it opens only on my click, with its address shown first (xterm.js asks).
 *
 * While the terminal has the keyboard, a key is the terminal's: Ctrl+K cuts a line in a shell
 * and Alt with an arrow moves a word, where elsewhere they open the command menu and go back a
 * page. Only what's pressed with ⌘ stays the app's.
 */
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as Xterm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";

/** This window's own name for itself, so the backend can tell its bell-seeing from another window's. */
const WINDOW_ID = `w-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
const inFront = () => document.visibilityState === "visible" && document.hasFocus();

/** How long until the stream is asked for again after it's refused or over: the backend has no hold on the terminal yet, or lost it for a moment. Longer each time. */
const TRY_AGAIN_MS = [500, 1000, 2000, 5000];

interface Props {
  id: string;
  /** Whether what's typed goes anywhere: not once its container is gone. */
  takesInput: boolean;
  /** Said under the screen's place while there's nothing to draw yet. */
  waitingWords: string;
}

export function TerminalScreen({ id, takesInput, waitingWords }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const takes = useRef(takesInput);
  takes.current = takesInput;
  const [drawn, setDrawn] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const holder = place.current;
    if (!holder) return;
    setDrawn(false);
    setProblem(undefined);
    const terminal = new Xterm({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      theme: { background: "#0d1117", foreground: "#e6edf3", cursor: "#e6edf3", selectionBackground: "#3b5070" },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(holder);

    let gone = false;
    /** While the screen as it was is being drawn, xterm.js answers the questions in it again: those answers aren't mine to send. */
    let drawing = true;

    // What I type, in order: one request at a time, and what's typed meanwhile goes with the next.
    const typed: Uint8Array[] = [];
    let sending = false;
    const send = async () => {
      if (sending) return;
      sending = true;
      while (typed.length > 0 && !gone) {
        const all = new Uint8Array(typed.reduce((sum, part) => sum + part.length, 0));
        let at = 0;
        for (const part of typed.splice(0)) {
          all.set(part, at);
          at += part.length;
        }
        try {
          await api.terminalInput(id, all);
          setProblem(undefined);
        } catch (error) {
          if (!gone) setProblem(error instanceof ApiError ? error.message : "What you typed didn't reach the terminal.");
          typed.length = 0;
        }
      }
      sending = false;
    };
    const encoder = new TextEncoder();

    // The size of this place, said to the backend: the terminal's size is that of the window typed in last.
    let sizeTimer: ReturnType<typeof setTimeout> | undefined;
    const takeMySize = () => {
      const mine = fit.proposeDimensions();
      if (!mine || !Number.isFinite(mine.cols) || !Number.isFinite(mine.rows) || mine.cols < 2 || mine.rows < 1) return;
      if (mine.cols === terminal.cols && mine.rows === terminal.rows) return;
      terminal.resize(mine.cols, mine.rows);
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(() => void api.terminalSize(id, { columns: mine.cols, rows: mine.rows }).catch(() => undefined), 80);
    };

    // Only from the window in front: nothing is typed in another, and what xterm.js answers to a program's question
    // there would be a second answer. With no window in front the backend's kept screen answers (session.ts).
    const onData = terminal.onData((data) => {
      if (drawing || !takes.current || !inFront()) return;
      takeMySize();
      typed.push(encoder.encode(data));
      void send();
    });
    // What a mouse says, where a program asked for it: bytes, not text.
    const onBinary = terminal.onBinary((data) => {
      if (drawing || !takes.current || !inFront()) return;
      typed.push(Uint8Array.from(data, (character) => character.charCodeAt(0) & 0xff));
      void send();
    });

    // After xterm.js took the key, and before the app's own shortcuts on the window would.
    const keepKey = (event: KeyboardEvent) => {
      if (!event.metaKey) event.stopPropagation();
    };
    holder.addEventListener("keydown", keepKey);

    const observer = new ResizeObserver(() => {
      if (!drawing) takeMySize();
    });
    observer.observe(holder);

    // Whether I'm looking: in front, with the keyboard. A bell behind another window still wants me.
    let said: boolean | undefined;
    const sayLooking = () => {
      const now = inFront();
      if (now === said) return;
      said = now;
      void api.terminalLooking(id, WINDOW_ID, now).catch(() => undefined);
    };
    window.addEventListener("focus", sayLooking);
    window.addEventListener("blur", sayLooking);
    document.addEventListener("visibilitychange", sayLooking);

    let source: EventSource | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    // A stream that broke without saying so stays open and silent (what's between this window and sluis can keep its
    // half open). The backend says "still here" every few seconds, so one that's silent for three of those is asked for again.
    let heard = Date.now();
    let silentAfterMs = Number.POSITIVE_INFINITY;
    const listening = setInterval(() => {
      if (source && source.readyState === EventSource.OPEN && Date.now() - heard > silentAfterMs) openAgain();
    }, 1000);
    const openAgain = () => {
      source?.close();
      source = undefined;
      clearTimeout(again);
      again = setTimeout(open, TRY_AGAIN_MS[Math.min(tries, TRY_AGAIN_MS.length - 1)]);
      tries += 1;
    };
    const open = () => {
      if (gone) return;
      said = inFront();
      source = new EventSource(`/api/terminals/${encodeURIComponent(id)}/stream?window=${WINDOW_ID}&looking=${said}`);
      source.addEventListener("screen", (message) => {
        const screen = JSON.parse(message.data as string) as { drawn: string; columns: number; rows: number; beatMs?: number };
        tries = 0;
        heard = Date.now();
        if (screen.beatMs) silentAfterMs = screen.beatMs * 3;
        drawing = true;
        terminal.reset();
        terminal.resize(screen.columns, screen.rows);
        terminal.write(bytesOf(screen.drawn), () => {
          drawing = false;
          setDrawn(true);
          takeMySize();
        });
      });
      source.addEventListener("data", (message) => {
        heard = Date.now();
        terminal.write(bytesOf(message.data as string));
      });
      source.addEventListener("beat", () => void (heard = Date.now()));
      // Another window was typed in: the terminal has its size now.
      source.addEventListener("size", (message) => {
        const size = JSON.parse(message.data as string) as { columns: number; rows: number };
        if (size.columns !== terminal.cols || size.rows !== terminal.rows) terminal.resize(size.columns, size.rows);
      });
      // Over (its container is gone, or the backend lost its hold), refused or cut: asked again in a moment, and the screen
      // comes whole. A terminal that's gone is taken off the page by its list, and this with it.
      source.addEventListener("over", openAgain);
      source.onerror = openAgain;
    };
    open();
    terminal.focus();

    return () => {
      gone = true;
      clearInterval(listening);
      clearTimeout(again);
      clearTimeout(sizeTimer);
      source?.close();
      observer.disconnect();
      holder.removeEventListener("keydown", keepKey);
      window.removeEventListener("focus", sayLooking);
      window.removeEventListener("blur", sayLooking);
      document.removeEventListener("visibilitychange", sayLooking);
      onData.dispose();
      onBinary.dispose();
      terminal.dispose();
    };
  }, [id]);

  return (
    <div className="relative min-h-0 min-w-0 flex-1 bg-[#0d1117]">
      <div ref={place} data-testid="terminal-screen" className="absolute inset-0 overflow-hidden px-3 py-2" />
      {!drawn && <p className="absolute inset-x-0 top-0 px-3 py-2 font-mono text-[13px] text-[#7d8590]">{waitingWords}</p>}
      {problem && (
        <p role="alert" className="absolute inset-x-0 bottom-0 bg-[#3d1d1d] px-3 py-1 text-xs text-[#ffb4b4]">
          {problem}
        </p>
      )}
    </div>
  );
}
