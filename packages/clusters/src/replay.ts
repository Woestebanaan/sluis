/**
 * For this package's tests: a wire that answers what Minikube once did (fixtures/minikube.json,
 * recorded 2026-12-13 and trimmed to what's read), and a stream that's a script. Nothing here
 * reaches a cluster.
 */
import recorded from "../fixtures/minikube.json";
import { connect, type CallOptions, type ClusterConnection, type ContainerStream, type Wire } from "./client";
import type { SignIn } from "./kubeconfig";

export type Recorded = keyof typeof recorded;
type Answer = Recorded | { status: number; body: unknown };

export interface Call {
  method: string;
  path: string;
  body?: unknown;
  contentType?: string;
}

/** A stream whose other end is the test: what it's sent is kept, and the test says what comes back and when it's over. */
export interface ScriptedStream extends ContainerStream {
  path: string;
  sent: Buffer[];
  inputEnded: boolean;
  says(channel: 1 | 2, text: string): void;
  ends(end?: { code?: number; said?: string }): void;
}

function scripted(path: string, refuse?: Error): ScriptedStream {
  const listeners: ((channel: 1 | 2, data: Buffer) => void)[] = [];
  let finish: (end: { code?: number; said?: string }) => void = () => undefined;
  const closed = new Promise<{ code?: number; said?: string }>((done) => {
    finish = done;
  });
  const opened: Promise<void> = refuse ? Promise.reject(refuse) : Promise.resolve();
  opened.catch(() => undefined);
  if (refuse) finish({});
  const stream: ScriptedStream = {
    path,
    sent: [],
    inputEnded: false,
    opened,
    closed,
    onOutput: (listener) => void listeners.push(listener),
    write: async (data) => void stream.sent.push(Buffer.from(data)),
    resize: () => undefined,
    endInput: () => void (stream.inputEnded = true),
    pause: () => undefined,
    resume: () => undefined,
    close: () => finish({}),
    says: (channel, text) => {
      for (const listener of listeners) listener(channel, Buffer.from(text));
    },
    ends: (end = { code: 0 }) => finish(end),
  };
  return stream;
}

export const SIGN_IN: SignIn = { server: "https://192.168.64.2:8443", namespace: "sluis", token: "a-token-for-the-tests" };

/**
 * A connection that answers each call with the first rule its `METHOD path` matches, in the
 * order given, and whose streams the test holds. A call no rule matches fails the test.
 */
export function replay(rules: readonly (readonly [RegExp, Answer])[], options: { onStream?: (stream: ScriptedStream) => void; refuseStream?: Error } = {}): { cluster: ClusterConnection; calls: Call[]; streams: ScriptedStream[] } {
  const calls: Call[] = [];
  const streams: ScriptedStream[] = [];
  const wire: Wire = {
    send: async (_signIn: SignIn, method: string, path: string, sent: CallOptions) => {
      calls.push({ method, path, ...(sent.body !== undefined ? { body: sent.body } : {}), ...(sent.contentType ? { contentType: sent.contentType } : {}) });
      const rule = rules.find(([pattern]) => pattern.test(`${method} ${path}`));
      if (!rule) throw new Error(`The test has no answer for ${method} ${path}`);
      const answer = typeof rule[1] === "string" ? recorded[rule[1]] : rule[1];
      return { status: answer.status, body: Buffer.from(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body)) };
    },
    open: (_signIn, path) => {
      const stream = scripted(path, options.refuseStream);
      streams.push(stream);
      options.onStream?.(stream);
      return stream;
    },
  };
  return { cluster: connect(async () => SIGN_IN, wire), calls, streams };
}
