/**
 * The connection to one cluster's API (PLAN.md M31; docs/notes/terminals.md, "The first box, on
 * Minikube"): a call over HTTPS with Node's own `https`, and a stream to a container as a
 * WebSocket (`ws`) on Kubernetes' v5 channels: 0 in, 1 out, 2 errors, 3 how it ended, 4 the
 * screen's size, and 255 to close one.
 *
 * The context's sign-in is read again from kubectl's files at every call and every stream, so a
 * token renewed there is used, and nothing of it is kept between two (CLAUDE.md, hard rule 7).
 * It goes to the cluster's own address and nowhere else: no redirect is followed, no proxy is
 * used, and the cluster's certificate is always checked. An error here names what the cluster
 * said and never what was sent.
 */
import { request as plainRequest } from "node:http";
import { request as secureRequest, type RequestOptions } from "node:https";
import WebSocket from "ws";
import { z } from "zod";
import type { SignIn } from "./kubeconfig";

/** What went wrong with a call, by what can be done about it. */
export type ClusterProblem =
  /** Nothing came: no connection, no answer in time, or a certificate that isn't the cluster's. */
  | "silent"
  /** The cluster doesn't take the sign-in (401) or doesn't allow it this (403). */
  | "refused"
  /** What was asked for isn't there (404). */
  | "missing"
  /** It's there already, or it changed meanwhile (409). */
  | "conflict"
  /** The cluster refused what was sent: a rule of the namespace, its quota, or a field (400, 422, and a 403 from a rule). */
  | "rejected"
  /** Anything else, the cluster's own trouble included. */
  | "failed";

export class ClusterError extends Error {
  override readonly name = "ClusterError";
  constructor(
    readonly problem: ClusterProblem,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Kubernetes' own answer to a call that failed. */
const statusSchema = z.looseObject({ message: z.string().optional(), reason: z.string().optional(), code: z.number().optional() });

/** How a program run in a container ended, from channel 3. */
const endSchema = z.looseObject({
  status: z.string().optional(),
  message: z.string().optional(),
  reason: z.string().optional(),
  details: z.looseObject({ causes: z.array(z.looseObject({ reason: z.string().optional(), message: z.string().optional() })).optional() }).optional(),
});

export interface CallOptions {
  /** Sent as JSON. */
  body?: unknown;
  /** The body's kind when it isn't plain JSON: a patch's. */
  contentType?: string;
  /** How long to wait for the whole answer. */
  timeoutMs?: number;
  /** An answer bigger than this is cut off and refused. */
  maxBytes?: number;
  /** Only the answer's last this many bytes are kept, from the first line that starts in them: a log's newest lines. Read as it comes, so no more is held. */
  keepLast?: number;
}

/** A stream to a container: an attached terminal, or a program run in it. */
export interface ContainerStream {
  /** Resolves when the cluster took the stream. Rejects with a ClusterError when it didn't. */
  readonly opened: Promise<void>;
  /** Resolves when it's over, with the program's exit code when the cluster said one. Never rejects. */
  readonly closed: Promise<{ code?: number; said?: string }>;
  /** What the container wrote: 1 is its output (all of it, on a TTY), 2 its errors. */
  onOutput(listener: (channel: 1 | 2, data: Buffer) => void): void;
  /** Sends input. Resolves once it's on its way, so a sender of much can wait its turn. */
  write(data: Buffer | string): Promise<void>;
  /** Tells a TTY its screen's size. */
  resize(columns: number, rows: number): void;
  /** Ends the input, as Ctrl+D at a line's start does: a program reading it sees its end. */
  endInput(): void;
  /** Holds back what the container writes, and lets it come again: for a reader that can't keep up. */
  pause(): void;
  resume(): void;
  close(): void;
}

/** What the rest of the package talks to a cluster through. The tests and the pretend cluster give their own. */
export interface ClusterConnection {
  /** The namespace of the context, where its terminals run. */
  namespace(): Promise<string>;
  /** A call that answers JSON, checked. Throws a ClusterError on anything but a 2xx. */
  call<Schema extends z.ZodType>(method: string, path: string, schema: Schema, options?: CallOptions): Promise<z.output<Schema>>;
  /** A call that answers text: a container's log. */
  text(path: string, options?: CallOptions): Promise<string>;
  /** Opens a stream to a container: `attach` or `exec`, with its query. */
  stream(path: string): ContainerStream;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

/** The problem a status code stands for. A 403 with the word "forbidden" by RBAC is a refusal; one from a rule of the namespace is a rejection. */
function problemOf(status: number, reason: string | undefined, message: string | undefined): ClusterProblem {
  if (status === 401) return "refused";
  if (status === 403) return /admission|ValidatingAdmissionPolicy|PodSecurity|exceeded quota|violates/i.test(message ?? "") ? "rejected" : "refused";
  if (status === 404) return "missing";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422 || reason === "Invalid" || reason === "BadRequest") return "rejected";
  return "failed";
}

const SILENT = "The cluster didn't answer. Check that it runs and that this machine reaches it.";

/** A failure below HTTP, in words. Never the error's own text: it can name a path of kubectl's files. */
function silentError(error: unknown): ClusterError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code ?? "";
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code)) return new ClusterError("silent", "The cluster's certificate isn't one kubectl's file vouches for, so sluis sent it nothing. Check the cluster's certificate authority in kubectl's file.");
  if (/ERR_OSSL|ERR_TLS|ERR_SSL/.test(code)) return new ClusterError("silent", "The client certificate or its key in kubectl's file couldn't be used. Check that they belong together.");
  return new ClusterError("silent", SILENT);
}

function refusal(status: number, body: Buffer): ClusterError {
  let said: z.infer<typeof statusSchema> = {};
  try {
    const parsed = statusSchema.safeParse(JSON.parse(body.toString("utf8")));
    if (parsed.success) said = parsed.data;
  } catch {
    // Not Kubernetes' own answer: something in front of the cluster said it, and its page isn't repeated.
  }
  const problem = problemOf(status, said.reason, said.message);
  const words = said.message ? said.message.slice(0, 600) : `It answered ${status}.`;
  if (status === 401) return new ClusterError(problem, "The cluster doesn't take this context's sign-in. If its token ran out, renew it in kubectl's file.", status);
  if (problem === "refused") return new ClusterError(problem, `The cluster doesn't allow this context that: ${words}`, status);
  return new ClusterError(problem, `The cluster said: ${words}`, status);
}

function tlsOf(signIn: SignIn): Pick<RequestOptions, "ca" | "cert" | "key" | "servername" | "rejectUnauthorized"> {
  return {
    rejectUnauthorized: true,
    ...(signIn.ca ? { ca: signIn.ca } : {}),
    ...(signIn.certificate ? { cert: signIn.certificate } : {}),
    ...(signIn.key ? { key: signIn.key } : {}),
    ...(signIn.serverName ? { servername: signIn.serverName } : {}),
  };
}

const headersOf = (signIn: SignIn): Record<string, string> => (signIn.token ? { authorization: `Bearer ${signIn.token}` } : {});

/** One call, answered whole. */
function send(signIn: SignIn, method: string, path: string, options: CallOptions): Promise<{ status: number; body: Buffer }> {
  const address = new URL(signIn.server + path);
  const body = options.body === undefined ? undefined : Buffer.from(typeof options.body === "string" ? options.body : JSON.stringify(options.body));
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const secure = address.protocol === "https:";

  return new Promise((done, failed) => {
    const request = (secure ? secureRequest : plainRequest)(
      address,
      {
        method,
        // One connection for one call: nothing that holds a sign-in outlives it.
        agent: false,
        ...(secure ? tlsOf(signIn) : {}),
        headers: {
          accept: "application/json",
          ...headersOf(signIn),
          ...(body ? { "content-type": options.contentType ?? "application/json", "content-length": String(body.length) } : {}),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let held = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            request.destroy();
            failed(new ClusterError("failed", "The cluster's answer was bigger than sluis takes."));
            return;
          }
          chunks.push(chunk);
          held += chunk.length;
          // Only the last bytes are wanted: what's before them is let go as the rest comes.
          if (options.keepLast !== undefined) while (chunks.length > 1 && held - (chunks[0]?.length ?? 0) >= options.keepLast) held -= chunks.shift()?.length ?? 0;
        });
        response.on("end", () => done({ status: response.statusCode ?? 0, body: Buffer.concat(chunks) }));
        response.on("error", () => failed(new ClusterError("silent", SILENT)));
      },
    );
    request.setTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, () => {
      request.destroy();
      failed(new ClusterError("silent", "The cluster took too long to answer. Check that it runs and that this machine reaches it."));
    });
    request.on("error", (error) => failed(silentError(error)));
    request.end(body);
  });
}

const END_INPUT = Buffer.from([255, 0]);

function open(signIn: Promise<SignIn>, path: string): ContainerStream {
  let socket: WebSocket | undefined;
  let wanted = true;
  const listeners: ((channel: 1 | 2, data: Buffer) => void)[] = [];
  let end: { code?: number; said?: string } = {};
  let finish: (end: { code?: number; said?: string }) => void = () => undefined;
  const closed = new Promise<{ code?: number; said?: string }>((done) => {
    finish = done;
  });

  const opened = signIn.then(
    (use) =>
      new Promise<void>((done, failed) => {
        if (!wanted) {
          finish(end);
          failed(new ClusterError("failed", "The stream was closed before it opened."));
          return;
        }
        const made = new WebSocket(use.server.replace(/^http/, "ws") + path, ["v5.channel.k8s.io"], {
          ...(use.server.startsWith("https:") ? tlsOf(use) : {}),
          headers: headersOf(use),
          followRedirects: false,
          handshakeTimeout: DEFAULT_TIMEOUT_MS,
          perMessageDeflate: false,
          maxPayload: 16 * 1024 * 1024,
        });
        socket = made;
        made.binaryType = "nodebuffer";
        let isOpen = false;
        made.once("open", () => {
          isOpen = true;
          if (made.protocol !== "v5.channel.k8s.io") {
            made.close();
            failed(new ClusterError("failed", "The cluster doesn't speak the stream sluis does (Kubernetes 1.30 or later)."));
          } else done();
        });
        made.once("unexpected-response", (_request, response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.length < 64 && chunks.push(chunk));
          response.on("end", () => failed(refusal(response.statusCode ?? 0, Buffer.concat(chunks))));
          response.on("error", () => failed(new ClusterError("silent", SILENT)));
        });
        made.on("error", (error) => {
          if (!isOpen) failed(silentError(error));
        });
        made.on("message", (data: Buffer) => {
          const channel = data[0];
          const rest = data.subarray(1);
          if (channel === 1 || channel === 2) for (const listener of listeners) listener(channel, rest);
          else if (channel === 3) end = endOf(rest);
        });
        made.once("close", () => finish(end));
      }),
    (error: unknown) => {
      finish(end);
      throw error;
    },
  );
  // Whoever opened it listens to `opened`; a failure nobody waits for isn't a crash.
  opened.catch(() => undefined);

  const channel = (number: number, data: Buffer | string): Promise<void> =>
    new Promise((done, failed) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        failed(new ClusterError("failed", "The stream to the container is closed."));
        return;
      }
      socket.send(Buffer.concat([Buffer.from([number]), typeof data === "string" ? Buffer.from(data) : data]), (error) => (error ? failed(new ClusterError("failed", "The stream to the container closed while sending.")) : done()));
    });

  return {
    opened,
    closed,
    onOutput: (listener) => void listeners.push(listener),
    write: (data) => channel(0, data),
    resize: (columns, rows) => void channel(4, JSON.stringify({ Width: columns, Height: rows })).catch(() => undefined),
    endInput: () => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(END_INPUT);
    },
    pause: () => socket?.pause(),
    resume: () => socket?.resume(),
    close: () => {
      wanted = false;
      if (socket && socket.readyState !== WebSocket.CLOSED) socket.close();
    },
  };
}

/** The last `bytes` of an answer, from the first line that starts in them, so none is cut in two; without a line's end there, from a character's start. */
function lastLines(body: Buffer, bytes: number): Buffer {
  if (body.length <= bytes) return body;
  const rest = body.subarray(body.length - bytes);
  const feed = rest.indexOf(0x0a);
  if (feed !== -1) return rest.subarray(feed + 1);
  let start = 0;
  while (start < rest.length && ((rest[start] ?? 0) & 0xc0) === 0x80) start += 1;
  return rest.subarray(start);
}

/** Channel 3's last word: Success, or a failure whose cause names the exit code. */
function endOf(data: Buffer): { code?: number; said?: string } {
  try {
    const parsed = endSchema.safeParse(JSON.parse(data.toString("utf8") || "{}"));
    if (!parsed.success) return {};
    if (parsed.data.status === "Success") return { code: 0 };
    const exit = parsed.data.details?.causes?.find((cause) => cause.reason === "ExitCode")?.message;
    const code = exit !== undefined && /^\d+$/.test(exit) ? Number(exit) : undefined;
    return { ...(code !== undefined ? { code } : {}), ...(parsed.data.message ? { said: parsed.data.message.slice(0, 600) } : {}) };
  } catch {
    return {};
  }
}

/** How a call and a stream reach the cluster. The tests give their own, which answers what a cluster once did. */
export interface Wire {
  send(signIn: SignIn, method: string, path: string, options: CallOptions): Promise<{ status: number; body: Buffer }>;
  open(signIn: Promise<SignIn>, path: string): ContainerStream;
}

/**
 * The connection to a context's cluster. `signIn` reads the context from kubectl's files as they
 * are now (kubeconfig.ts); it's called for every call and every stream.
 */
export function connect(signIn: () => Promise<SignIn>, wire: Wire = { send, open }): ClusterConnection {
  const answered = async (method: string, path: string, options: CallOptions): Promise<Buffer> => {
    const answer = await wire.send(await signIn(), method, path, options);
    if (answer.status < 200 || answer.status >= 300) throw refusal(answer.status, answer.body);
    return answer.body;
  };
  return {
    namespace: async () => (await signIn()).namespace,
    call: async (method, path, schema, options = {}) => {
      const body = await answered(method, path, options);
      let json: unknown;
      try {
        json = JSON.parse(body.toString("utf8"));
      } catch {
        throw new ClusterError("failed", "The cluster's answer wasn't the JSON its API gives. Check the address in kubectl's file: something else may answer there.");
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) throw new ClusterError("failed", "The cluster's answer wasn't of the shape its API gives. Check the address in kubectl's file, and the cluster's version.");
      return parsed.data;
    },
    text: async (path, options = {}) => {
      const body = await answered("GET", path, options);
      return (options.keepLast === undefined ? body : lastLines(body, options.keepLast)).toString("utf8");
    },
    stream: (path) => wire.open(signIn(), path),
  };
}
